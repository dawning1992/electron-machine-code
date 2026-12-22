#include <node_api.h>
#if defined(MACHINE_CROSS)
#include "cross.h"
#elif defined(_WIN32)
#include <windows.h>
#elif defined(__APPLE__)
#include <CoreFoundation/CoreFoundation.h>
#include <IOKit/IOKitLib.h>
#elif defined(__linux__)
#include <fcntl.h>
#include <unistd.h>
#else
#error 当前系统尚无机器码采集实现
#endif

#ifdef _WIN32
// Electron 可重命名可执行文件，不能将 Node-API 静态绑定到 node.exe。
// 从宿主导出表解析，等价于 node-gyp 延迟加载钩子选择当前进程的行为。
template<typename T>
static T hostApi(const char* name) {
    return reinterpret_cast<T>(GetProcAddress(GetModuleHandleW(nullptr), name));
}

// 依据微软 RawSMBIOSData 和 DMTF DSP0134 Type 1，2.6 起 UUID 前三段按小端。
// 输入仅在本次调用有效，固件长度不可信，拒绝所有越界记录。输出需预留 33 字节。
static void parseUuid(const unsigned char* data, DWORD size, char* output) {
    if (size < 8) return;
    const size_t length = data[4] | (data[5] << 8) | (data[6] << 16) | (size_t(data[7]) << 24);
    if (length > size - 8) return;
    const size_t end = 8 + length;
    for (size_t i = 8; i + 4 <= end;) {
        size_t n = data[i+1];
        if (n < 4 || i+n > end || data[i] == 127) break;
        if (data[i] == 1 && n >= 24) {
            const bool le = data[1] > 2 || (data[1] == 2 && data[2] >= 6);
            static constexpr int order[] = {3,2,1,0,5,4,7,6};
            const char* hex = "0123456789abcdef";
            for (int j = 0; j < 16; ++j) {
                auto b = data[i+8+(le && j < 8 ? order[j] : j)];
                output[j*2] = hex[b >> 4];
                output[j*2+1] = hex[b & 15];
            }
            output[32] = 0;
            return;
        }
        i += n;
        while (i+1 < end && (data[i] || data[i+1])) ++i;
        i += 2;
    }
}
#endif

// 内部同步采集，无参数，返回可读候选值。无缓存，可重入。采集失败省略该字段。
// 数据仅用于主进程派生摘要，不得写日志或传给页面。
static napi_value collect(napi_env env, napi_callback_info) {
#ifdef _WIN32
    auto create = hostApi<decltype(&napi_create_object)>("napi_create_object");
    auto string = hostApi<decltype(&napi_create_string_utf8)>("napi_create_string_utf8");
    auto set = hostApi<decltype(&napi_set_named_property)>("napi_set_named_property");
    if (!create || !string || !set) return nullptr;
#else
    auto create = napi_create_object;
    auto string = napi_create_string_utf8;
    auto set = napi_set_named_property;
#endif
    napi_value out;
    if (create(env, &out) != napi_ok) return nullptr;
    auto put = [&](const char* key, const char* s) {
        napi_value v;
        if (*s && string(env, s, NAPI_AUTO_LENGTH, &v) == napi_ok)
            set(env, out, key, v);
    };
#ifdef _WIN32
    constexpr DWORD provider = 0x52534d42;
    DWORD size = GetSystemFirmwareTable(provider, 0, nullptr, 0);
    if (size >= 8 && size <= 16 * 1024 * 1024) {
        auto heap = GetProcessHeap();
        auto data = static_cast<unsigned char*>(HeapAlloc(heap, 0, size));
        if (data) {
            char uuid[33];
            uuid[0] = 0;
            if (GetSystemFirmwareTable(provider, 0, data, size) == size)
                parseUuid(data, size, uuid);
            HeapFree(heap, 0, data);
            put("smbios", uuid);
        }
    }
    char guid[128];
    DWORD bytes = sizeof(guid);
    if (RegGetValueA(HKEY_LOCAL_MACHINE, "SOFTWARE\\Microsoft\\Cryptography",
        "MachineGuid", RRF_RT_REG_SZ | RRF_SUBKEY_WOW6464KEY, nullptr, guid, &bytes) == 0)
        put("windows", guid);
#elif defined(__APPLE__)
    auto service = IOServiceGetMatchingService(MACH_PORT_NULL, IOServiceMatching("IOPlatformExpertDevice"));
    if (service) {
        auto uuid = IORegistryEntryCreateCFProperty(service, CFSTR("IOPlatformUUID"), kCFAllocatorDefault, 0);
        char buf[128];
        if (uuid && CFGetTypeID(uuid) == CFStringGetTypeID() &&
            CFStringGetCString((CFStringRef)uuid, buf, sizeof(buf), kCFStringEncodingUTF8))
            put("platform", buf);
        if (uuid) CFRelease(uuid);
        IOObjectRelease(service);
    }
#elif defined(__linux__)
    // 使用宿主 libc 的基础接口，避免引入特定发行版的 libstdc++ 版本依赖。
    // 设备树字符串可含结尾空字节。短读继续，拒绝被截断或含中间空字节的值。
    auto load = [&](const char* key, const char* path) {
        int fd = open(path, O_RDONLY | O_CLOEXEC);
        if (fd < 0) return;
        char buf[256];
        size_t used = 0;
        while (used < sizeof(buf)) {
            auto n = read(fd, buf + used, sizeof(buf) - used);
            if (n < 0) { close(fd); return; }
            if (!n) break;
            used += n;
        }
        close(fd);
        if (used == sizeof(buf)) return;
        while (used && !buf[used-1]) --used;
        for (size_t i = 0; i < used; ++i) if (!buf[i]) return;
        buf[used] = 0;
        put(key, buf);
    };
    load("smbios", "/sys/class/dmi/id/product_uuid");
    load("board", "/sys/class/dmi/id/board_serial");
    load("device", "/sys/firmware/devicetree/base/serial-number");
    load("linux", "/etc/machine-id");
    load("dbus", "/var/lib/dbus/machine-id");
#endif
    return out;
}

#include "shares.h"

NAPI_MODULE_INIT() {
#ifdef _WIN32
    auto create = hostApi<decltype(&napi_create_function)>("napi_create_function");
    auto attach = hostApi<decltype(&napi_set_named_property)>("napi_set_named_property");
    if (!create || !attach) return nullptr;
#else
    auto create = napi_create_function;
    auto attach = napi_set_named_property;
#endif
    napi_value fn;
    if (create(env, "collect", NAPI_AUTO_LENGTH, collect, nullptr, &fn) != napi_ok) return nullptr;
    napi_value operation;
    if (create(env, "interpolate", NAPI_AUTO_LENGTH, interpolate, nullptr, &operation) != napi_ok ||
        attach(env, fn, "interpolate", operation) != napi_ok) return nullptr;
    return fn;
}
