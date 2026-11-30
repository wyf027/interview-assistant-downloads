# macOS 自动读屏试用版

适用于 Apple 芯片、macOS 12 及以上。用于浏览器里的公开模拟题，使用 Apple Vision 在本机识别题目文字。

## 使用

1. 在主窗口回答区选择「已配置模型」或「本机 llama.cpp」。「已配置模型」使用设置里的 AI 回答服务，把识别出的题干和选项发送给该服务。本机模式连接 `127.0.0.1:8080`，需自行启动 `llama-server` 并加载模型。
2. 点「自动读屏」，首次使用按系统提示授权屏幕录制。系统要求重启应用时，重新打开后再启动读屏。
3. 切到浏览器中的公开模拟题，将鼠标移到题目附近。参考答案显示在小窗里，翻回已答的题会优先复用本次应用运行期间的缓存。遇到布局复杂的页面，可以停止自动读屏，再点「框选」读取一次题干和选项。
4. 「答案窗设置」可以分别调节背景和文字的不透明度，也可打开鼠标穿透。从主窗口或答案窗点「停止读屏」结束。

模拟题布局和模型会影响结果。答案窗显示的是参考答案，请核对题目和选项。OCR 处理屏幕文字，公式、低清晰度图片和复杂分栏页面可能需要框选。

## 构建

使用原版 `0.2.0-beta.2` Apple 芯片 DMG 中的 `面试助手.app`。构建需要 macOS、Python 3 和 Xcode 命令行工具。脚本校验原版归档头和待替换资源，输出单独的应用包。

```sh
python3 patches/macos-screen-reader/build.py '/path/to/original/面试助手.app' '/path/to/output/面试助手.app'
node --test patches/macos-screen-reader/question.test.cjs
```

此版本基于 [JWM0203/MeetingCopilot](https://github.com/JWM0203/MeetingCopilot)，macOS 读屏功能参考仓库中的 [Windows 补丁](https://github.com/wyf027/interview-assistant-downloads/pull/1)，沿用 Apache 2.0 许可。构建使用临时签名，发布包未经 Apple 公证。
