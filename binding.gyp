{
  "targets": [{
    "target_name": "machine_code",
    "sources": ["machine.cc"],
    "defines": ["NAPI_VERSION=8"],
    "conditions": [
      ["OS=='mac'", {"libraries":["-framework IOKit","-framework CoreFoundation"]}],
      ["OS=='win'", {"libraries":["advapi32.lib"],"msvs_settings":{"VCCLCompilerTool":{"AdditionalOptions":["/utf-8"]}}}]
    ]
  }]
}
