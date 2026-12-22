#pragma once

// Shamir (1979) 的二取三特例。按 FIPS 197 第 4 节在 GF(256) 上运算，
// 约简多项式为 x^8+x^4+x^3+x+1。固定八轮，分支只取决于公开的坐标系数。
static unsigned char multiplyByte(unsigned char a, unsigned char factor) {
    unsigned char result = 0;
    for (int bit = 0; bit < 8; ++bit) {
        if (factor & 1) result ^= a;
        a = static_cast<unsigned char>((a << 1) ^ (0x1b & -(a >> 7)));
        factor >>= 1;
    }
    return result;
}

// 内部接口 interpolate(frame)：同步原地补齐种子和三份分片，不留存 JS 指针。
// 参数为独占的 130 字节 Uint8Array。前两字节为不同的已知坐标，之后为
// 4 个 32 字节槽，槽 0 是种子，槽 1～3 是分片。初始化须提供独立随机的
// 槽 0、1，恢复须由上层校验两份分片和重建结果。返回原数组，参数错误抛出
// TypeError。无全局状态，可重入；调用方须在使用后清空整个数组。
static napi_value interpolate(napi_env env, napi_callback_info info) {
#ifdef _WIN32
    auto args = hostApi<decltype(&napi_get_cb_info)>("napi_get_cb_info");
    auto inspect = hostApi<decltype(&napi_get_typedarray_info)>("napi_get_typedarray_info");
    auto reject = hostApi<decltype(&napi_throw_type_error)>("napi_throw_type_error");
    if (!args || !inspect || !reject) return nullptr;
#else
    auto args = napi_get_cb_info;
    auto inspect = napi_get_typedarray_info;
    auto reject = napi_throw_type_error;
#endif
    size_t argc = 1, length = 0;
    napi_value frame;
    napi_typedarray_type type;
    void* ptr = nullptr;
    if (args(env, info, &argc, &frame, nullptr, nullptr) != napi_ok || argc != 1 ||
        inspect(env, frame, &type, &length, &ptr, nullptr, nullptr) != napi_ok ||
        type != napi_uint8_array || length != 130 || !ptr) {
        reject(env, nullptr, "需要 130 字节的分片缓冲区");
        return nullptr;
    }
    auto bytes = static_cast<unsigned char*>(ptr);
    const unsigned x = bytes[0], y = bytes[1];
    if (x > 3 || y > 3 || x == y) {
        reject(env, nullptr, "分片坐标无效");
        return nullptr;
    }
    // 两点唯一确定一次多项式。坐标差只能为 1、2、3，用对应逆元恢复斜率。
    constexpr unsigned char inverse[] = {0, 1, 0x8d, 0xf6};
    for (unsigned i = 0; i < 32; ++i) {
        auto slot = bytes + 2 + i;
        const auto a = slot[x * 32], b = slot[y * 32];
        const auto slope = multiplyByte(a ^ b, inverse[x ^ y]);
        for (unsigned z = 0; z < 4; ++z)
            slot[z * 32] = a ^ multiplyByte(slope, x ^ z);
    }
    return frame;
}
