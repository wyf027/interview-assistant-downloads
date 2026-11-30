# macOS 自动读屏试用版

适用于 Apple 芯片、macOS 12 及以上。开启自动读屏后，单击其他应用中的任意位置，会分析点击所在的显示器。

## 使用

1. 在主窗口回答区选择「已配置模型」或「本机 llama.cpp」。「已配置模型」优先使用应用里的视觉模型，并把当前屏幕截图发给该服务。仅配置文字模型时，Apple Vision 在本机识字，应用只把识别出的文字发给模型。本机模式使用本机 OCR，并连接 `127.0.0.1:8080` 的 `llama-server`。
2. 点「自动读屏」，首次使用按系统提示授权屏幕录制。系统要求重启应用时，重新打开后再启动读屏。
3. 在想分析的屏幕上单击一次。桌面应用、网页和普通文字都可触发，结果显示在小窗里。再次点击会分析新的画面。
4. 从主窗口或答案窗点「停止读屏」结束。「答案窗设置」可以分别调节背景和文字的不透明度，也可打开鼠标穿透。要分析公开模拟题的一小块区域，可点「框选」。

## 构建

使用原版 `0.2.0-beta.2` Apple 芯片 DMG 中的 `面试助手.app`。构建需要 macOS、Python 3 和 Xcode 命令行工具。脚本校验原版归档头和待替换资源，输出单独的应用包。

```sh
python3 patches/macos-screen-reader/build.py '/path/to/original/面试助手.app' '/path/to/output/面试助手.app'
node --test patches/screen-analysis/question.test.cjs
```

此版本基于 [JWM0203/MeetingCopilot](https://github.com/JWM0203/MeetingCopilot)，macOS 读屏功能参考仓库中的 [Windows 补丁](https://github.com/wyf027/interview-assistant-downloads/pull/1)，沿用 Apache 2.0 许可。构建使用临时签名，发布包未经 Apple 公证。
