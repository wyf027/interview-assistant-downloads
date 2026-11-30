## Windows x64 单击分析屏幕试用版

在主窗口回答区开启「自动读屏」，然后在要分析的显示器上单击。桌面应用、网页和普通文字都可触发。应用会分析点击所在的屏幕，并在小窗显示结果。

- 视觉模型接收截图。只配置文字模型时，Windows OCR 在本机读取文字，应用只发送识别出的文字。
- 本地 FunASR 会检查依赖，必要时在当前用户的应用数据目录初始化。首次初始化和模型下载需要联网。
- 可在原版 Windows 题库试用版上直接安装升级。安装包使用当前用户的应用程序目录。
- Windows 安装包未签名。发布文件附带 SHA-256 校验。

[使用说明](https://github.com/wyf027/interview-assistant-downloads/blob/main/patches/windows-screen-analysis/README.md) · [macOS 公开试用包](https://github.com/wyf027/interview-assistant-downloads/releases/tag/v0.2.0-beta.3-macos-reader)
