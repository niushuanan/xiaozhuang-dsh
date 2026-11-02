/** On-demand macOS VM, per-process physical footprint, native app artwork, and application quit. */
#import <AppKit/AppKit.h>
#import <Foundation/Foundation.h>
#include <libproc.h>
#include <mach/mach.h>
#include <sys/resource.h>
#include <sys/sysctl.h>
#include <unistd.h>

static void WriteJSON(id value) {
    NSData *data = [NSJSONSerialization dataWithJSONObject:value options:0 error:nil];
    if (data) fwrite(data.bytes, 1, data.length, stdout);
    fputc('\n', stdout);
}

static NSString *AppPath(NSString *executable) {
    NSRange range = [executable rangeOfString:@".app/"];
    return range.location == NSNotFound ? nil : [[executable substringToIndex:range.location + 4] stringByResolvingSymlinksInPath];
}

static NSDictionary *Artwork(NSString *path) {
    NSImage *image = [[NSWorkspace sharedWorkspace] iconForFile:path];
    NSBitmapImageRep *bitmap = [[NSBitmapImageRep alloc] initWithBitmapDataPlanes:NULL pixelsWide:64 pixelsHigh:64
        bitsPerSample:8 samplesPerPixel:4 hasAlpha:YES isPlanar:NO colorSpaceName:NSDeviceRGBColorSpace bytesPerRow:256 bitsPerPixel:32];
    [NSGraphicsContext saveGraphicsState];
    [NSGraphicsContext setCurrentContext:[NSGraphicsContext graphicsContextWithBitmapImageRep:bitmap]];
    [image drawInRect:NSMakeRect(0, 0, 64, 64) fromRect:NSZeroRect operation:NSCompositingOperationCopy fraction:1];
    [NSGraphicsContext restoreGraphicsState];
    double weights[12] = {0}, reds[12] = {0}, greens[12] = {0}, blues[12] = {0};
    for (NSInteger y = 0; y < 64; y++) for (NSInteger x = 0; x < 64; x++) {
        NSColor *c = [[bitmap colorAtX:x y:y] colorUsingColorSpace:[NSColorSpace deviceRGBColorSpace]];
        CGFloat h = 0, s = 0, b = 0, a = 0;
        [c getHue:&h saturation:&s brightness:&b alpha:&a];
        if (a < .7 || s < .2 || b < .2 || b > .99) continue;
        int bin = MIN(11, (int)(h * 12));
        double weight = a * s;
        weights[bin] += weight; reds[bin] += c.redComponent * weight;
        greens[bin] += c.greenComponent * weight; blues[bin] += c.blueComponent * weight;
    }
    int best = 0;
    for (int i = 1; i < 12; i++) if (weights[i] > weights[best]) best = i;
    NSString *color = @"#64748b";
    if (weights[best] > 0) color = [NSString stringWithFormat:@"#%02x%02x%02x",
        (int)(255 * reds[best] / weights[best]), (int)(255 * greens[best] / weights[best]), (int)(255 * blues[best] / weights[best])];
    NSData *png = [bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
    return @{ @"icon": [@"data:image/png;base64," stringByAppendingString:[png base64EncodedStringWithOptions:0]], @"color": color };
}

static NSDictionary *SystemMemory(void) {
    uint64_t total = 0; size_t size = sizeof(total);
    if (sysctlbyname("hw.memsize", &total, &size, NULL, 0) != 0) return nil;
    vm_statistics64_data_t vm = {0};
    mach_msg_type_number_t count = HOST_VM_INFO64_COUNT;
    mach_port_t host = mach_host_self();
    kern_return_t status = host_statistics64(host, HOST_VM_INFO64, (host_info64_t)&vm, &count);
    mach_port_deallocate(mach_task_self(), host);
    if (status != KERN_SUCCESS) return nil;
    uint64_t page = (uint64_t)getpagesize();
    uint64_t compressed = vm.compressor_page_count * page;
    uint64_t wired = vm.wire_count * page;
    uint64_t app = (vm.internal_page_count > vm.purgeable_count ? vm.internal_page_count - vm.purgeable_count : 0) * page;
    uint64_t used = MIN(total, app + wired + compressed);
    uint64_t cached = MIN(total - used, (vm.external_page_count + vm.purgeable_count) * page);
    int pressure = 0; size = sizeof(pressure);
    BOOL pressureRead = sysctlbyname("kern.memorystatus_vm_pressure_level", &pressure, &size, NULL, 0) == 0;
    struct xsw_usage swap = {0}; size = sizeof(swap);
    BOOL swapRead = sysctlbyname("vm.swapusage", &swap, &size, NULL, 0) == 0;
    id pressureName = !pressureRead ? [NSNull null] : pressure == 1 ? @"normal" : pressure == 2 ? @"warning" : pressure == 4 ? @"critical" : (id)[NSNull null];
    return @{ @"total": @(total), @"used": @(used), @"cached": @(cached), @"free": @(total - used - cached),
        @"compressed": @(compressed), @"wired": @(wired), @"appMemory": @(app),
        @"swap": swapRead ? @(swap.xsu_used) : (id)[NSNull null], @"pressure": pressureName };
}

static NSMutableDictionary *Processes(void) {
    int capacity = proc_listallpids(NULL, 0) + 256;
    pid_t *pids = calloc((size_t)capacity, sizeof(pid_t));
    int count = proc_listallpids(pids, capacity * (int)sizeof(pid_t));
    NSMutableDictionary *processes = [NSMutableDictionary dictionary];
    for (int i = 0; i < count; i++) {
        pid_t pid = pids[i];
        if (pid <= 0 || pid == getpid()) continue;
        struct proc_bsdinfo info = {0};
        if (proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, sizeof(info)) != sizeof(info) || info.pbi_uid != getuid()) continue;
        char buffer[PROC_PIDPATHINFO_MAXSIZE] = {0};
        if (proc_pidpath(pid, buffer, sizeof(buffer)) <= 0) continue;
        rusage_info_current usage = {0};
        if (proc_pid_rusage(pid, RUSAGE_INFO_CURRENT, (rusage_info_t *)&usage) != 0) continue;
        NSString *path = [NSString stringWithUTF8String:buffer];
        if (!path) continue;
        processes[@(pid)] = @{ @"pid": @(pid), @"parent": @(info.pbi_ppid), @"path": path,
            @"bytes": @(usage.ri_phys_footprint), @"bundle": AppPath(path) ?: @"" };
    }
    free(pids);
    return processes;
}

static NSArray *Applications(BOOL artwork) {
    NSDictionary *processes = Processes();
    NSMutableDictionary *running = [NSMutableDictionary dictionary];
    for (NSRunningApplication *app in NSWorkspace.sharedWorkspace.runningApplications) {
        NSString *path = AppPath([app.bundleURL.path stringByAppendingString:@"/"]);
        if (path && !app.terminated && app.processIdentifier > 0) {
            NSRunningApplication *current = running[path];
            NSInteger score = (app.activationPolicy == NSApplicationActivationPolicyRegular ? 100 : app.activationPolicy == NSApplicationActivationPolicyAccessory ? 50 : 0) + ([app.bundleURL.path isEqualToString:path] ? 10 : 0);
            NSInteger oldScore = current ? (current.activationPolicy == NSApplicationActivationPolicyRegular ? 100 : current.activationPolicy == NSApplicationActivationPolicyAccessory ? 50 : 0) + ([current.bundleURL.path isEqualToString:path] ? 10 : 0) : -1;
            if (score > oldScore) running[path] = app;
        }
    }
    NSMutableDictionary *groups = [NSMutableDictionary dictionary];
    for (NSDictionary *process in processes.allValues) {
        NSString *bundle = process[@"bundle"];
        NSDictionary *ancestor = process;
        NSMutableSet *visited = [NSMutableSet set];
        while (bundle.length == 0 && ancestor && ![visited containsObject:ancestor[@"pid"]]) {
            [visited addObject:ancestor[@"pid"]];
            ancestor = processes[ancestor[@"parent"]];
            if (ancestor) bundle = ancestor[@"bundle"];
        }
        NSRunningApplication *owner = running[bundle];
        if ([bundle hasPrefix:@"/System/"] && (!owner || owner.activationPolicy != NSApplicationActivationPolicyRegular)) bundle = @"";
        NSString *key = bundle.length ? bundle : @"background";
        NSMutableDictionary *group = groups[key];
        if (!group) {
            NSRunningApplication *application = running[bundle];
            NSDictionary *info = bundle.length ? [NSBundle bundleWithPath:bundle].infoDictionary : nil;
            NSString *label = application.localizedName ?: info[@"CFBundleDisplayName"] ?: info[@"CFBundleName"] ?: [bundle.lastPathComponent stringByDeletingPathExtension];
            NSString *bundleID = application.bundleIdentifier ?: info[@"CFBundleIdentifier"] ?: @"";
            BOOL canQuit = application && application.finishedLaunching && ![bundle hasPrefix:@"/System/Library/"] && application.activationPolicy != NSApplicationActivationPolicyProhibited && processes[@(application.processIdentifier)] != nil;
            group = [@{ @"id": key, @"name": label ?: @"", @"bundleId": bundleID, @"pid": @(application ? application.processIdentifier : 0),
                @"canQuit": @(canQuit), @"background": @(bundle.length == 0), @"bytes": @0, @"processes": [NSMutableArray array] } mutableCopy];
            groups[key] = group;
        }
        group[@"bytes"] = @([group[@"bytes"] unsignedLongLongValue] + [process[@"bytes"] unsignedLongLongValue]);
        [group[@"processes"] addObject:@{ @"pid": process[@"pid"], @"name": [process[@"path"] lastPathComponent], @"bytes": process[@"bytes"] }];
    }
    NSMutableArray *apps = [NSMutableArray array];
    for (NSString *key in groups) {
        NSMutableDictionary *group = groups[key];
        if ([group[@"bytes"] unsignedLongLongValue] == 0) continue;
        BOOL background = [group[@"background"] boolValue];
        NSString *iconPath = background ? @"/System/Applications/Utilities/Activity Monitor.app" : key;
        if (artwork) [group addEntriesFromDictionary:Artwork(iconPath)];
        group[@"processCount"] = @([group[@"processes"] count]);
        group[@"processes"] = [group[@"processes"] sortedArrayUsingComparator:^NSComparisonResult(NSDictionary *a, NSDictionary *b) { return [b[@"bytes"] compare:a[@"bytes"]]; }];
        [apps addObject:group];
    }
    return [apps sortedArrayUsingComparator:^NSComparisonResult(NSDictionary *a, NSDictionary *b) { return [b[@"bytes"] compare:a[@"bytes"]]; }];
}

static int QuitApplication(NSString *path, pid_t pid, BOOL force) {
    struct proc_bsdinfo info = {0};
    NSRunningApplication *app = [NSRunningApplication runningApplicationWithProcessIdentifier:pid];
    NSString *outer = AppPath([app.bundleURL.path stringByAppendingString:@"/"]);
    if (!app || app.terminated || ![outer isEqualToString:path] || [outer hasPrefix:@"/System/Library/"] || app.activationPolicy == NSApplicationActivationPolicyProhibited
        || proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, sizeof(info)) != sizeof(info) || info.pbi_uid != getuid()) {
        WriteJSON(@{ @"error": @"not-running" }); return 1;
    }
    BOOL requested = force ? app.forceTerminate : app.terminate;
    WriteJSON(@{ @"requested": @(requested), @"terminated": @(app.terminated) });
    return requested ? 0 : 1;
}

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        if (argc == 5 && strcmp(argv[1], "quit") == 0) return QuitApplication([NSString stringWithUTF8String:argv[2]], (pid_t)atoi(argv[3]), strcmp(argv[4], "force") == 0);
        if ((argc != 2 && argc != 3) || strcmp(argv[1], "snapshot") != 0) { WriteJSON(@{ @"error": @"invalid-command" }); return 1; }
        NSDictionary *memory = SystemMemory();
        if (!memory) { WriteJSON(@{ @"error": @"metrics-unavailable" }); return 1; }
        NSMutableDictionary *result = [memory mutableCopy];
        result[@"generatedAt"] = @((uint64_t)(NSDate.date.timeIntervalSince1970 * 1000));
        result[@"apps"] = Applications(argc == 2);
        WriteJSON(result);
    }
    return 0;
}
