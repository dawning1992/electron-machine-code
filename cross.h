#pragma once
// 仅供无目标 SDK 的 Clang 交叉构建。声明来自 Windows SDK 的
// libloaderapi、sysinfoapi、heapapi、winreg 以及 Linux POSIX 文件接口。
// 只支持 Windows x64/ARM64 的 LLP64 和 Linux 64 位 LP64，禁止复用到 32 位。
static_assert(sizeof(void*) == 8, "交叉构建仅支持 64 位");
#ifdef _WIN32
using DWORD = unsigned long;
using UINT = unsigned int;
using HKEY = void*;
#define HKEY_LOCAL_MACHINE ((HKEY)(intptr_t)(int32_t)0x80000002)
constexpr DWORD RRF_RT_REG_SZ = 2, RRF_SUBKEY_WOW6464KEY = 0x10000;
extern "C" {
__declspec(dllimport) void* GetModuleHandleW(const wchar_t*);
__declspec(dllimport) void (*GetProcAddress(void*, const char*))();
__declspec(dllimport) UINT GetSystemFirmwareTable(DWORD, DWORD, void*, DWORD);
__declspec(dllimport) void* GetProcessHeap();
__declspec(dllimport) void* HeapAlloc(void*, DWORD, size_t);
__declspec(dllimport) int HeapFree(void*, DWORD, void*);
__declspec(dllimport) long RegGetValueA(HKEY, const char*, const char*, DWORD, DWORD*, void*, DWORD*);
}
#elif defined(__linux__)
constexpr int O_RDONLY = 0, O_CLOEXEC = 02000000;
extern "C" int open(const char*, int, ...);
extern "C" long read(int, void*, size_t);
extern "C" int close(int);
#endif
