#!/bin/bash
# 维护者在 macOS 上构建六个 Node-API 8 二进制。需要 Xcode 命令行工具、
# Node 头文件和 Rust 附带的 LLD。任一目标失败均中止，禁止发布不完整的包。
set -euo pipefail
cd "$(dirname "$0")/.."
inc=${NODE_INCLUDE:-"$(dirname "$(command -v node)")/../include/node"}
lld=${LLD:-"$(rustc --print sysroot)/lib/rustlib/$(rustc -vV | awk '/^host:/ {print $2}')/bin/rust-lld"}
work=$(mktemp -d)
trap 'rm -r "$work"' EXIT
flags=(-std=c++17 -O2 -fno-exceptions -fno-rtti -DNAPI_VERSION=8 -I"$inc")
cross=(-ffreestanding -DMACHINE_CROSS -DBUILDING_NODE_EXTENSION)
printf '%s\n' 'LIBRARY KERNEL32.dll' EXPORTS GetModuleHandleW GetProcAddress GetSystemFirmwareTable GetProcessHeap HeapAlloc HeapFree > "$work/kernel32.def"
printf '%s\n' 'LIBRARY ADVAPI32.dll' EXPORTS RegGetValueA > "$work/advapi32.def"
for arch in x64 arm64; do
  cpu=x86_64; mac=x86_64
  if [[ $arch == arm64 ]]; then cpu=aarch64; mac=arm64; fi
  mkdir -p "$work"/{darwin,win32,linux}-$arch
  clang++ "${flags[@]}" -arch "$mac" -mmacosx-version-min=11.0 -bundle -undefined dynamic_lookup machine.cc -framework IOKit -framework CoreFoundation -o "$work/darwin-$arch/machine_code.node"
  clang++ "${flags[@]}" "${cross[@]}" -target "$cpu-linux-gnu" -fPIC -c machine.cc -o "$work/linux.o"
  "$lld" -flavor gnu -shared -z noexecstack -o "$work/linux-$arch/machine_code.node" "$work/linux.o"
  clang++ "${flags[@]}" "${cross[@]}" -target "$cpu-pc-windows-msvc" -c machine.cc -o "$work/win.obj"
  for lib in kernel32 advapi32; do
    "$lld" -flavor link /lib /machine:$arch /def:"$work/$lib.def" /out:"$work/$lib.lib"
  done
  "$lld" -flavor link /machine:$arch /dll /noentry /noimplib /nodefaultlib /out:"$work/win32-$arch/machine_code.node" "$work/win.obj" "$work/kernel32.lib" "$work/advapi32.lib"
done
mkdir -p prebuilds
cp -R "$work"/{darwin,win32,linux}-{arm64,x64} prebuilds/
