# Windows 单击分析屏幕

`0.2.0-beta.5` x64 安装包在原版题库试用版上增加了单击分析。打开面试助手，在回答区选模型并开启「自动读屏」，然后单击任意应用内的画面。面试助手会读取鼠标所在显示器并在小窗显示分析结果。要结束可点「停止读屏」。

- 配置了视觉模型时，截图会发送给所选服务。只配置文字模型时，Windows OCR 在本机识别画面文字，应用只发送识别出的文字。识别语言来自 Windows 的 OCR 语言包。
- 本机模式使用 Windows OCR，并连接自己启动的 `127.0.0.1:8080` llama.cpp 服务。安装包内含读取屏幕所需的 Windows 助手。

仓库的 [Windows 构建工作流](../../.github/workflows/build-windows-reader.yml)从校验后的 `0.2.0-beta.2` 安装包取原版 Windows 程序，构建随应用发布的辅助程序、更新 Electron 资源并生成新安装包。工作流用 Windows 运行器测试安装升级、题库和单击后的截图分析。

原版应用基于 [JWM0203/MeetingCopilot](https://github.com/JWM0203/MeetingCopilot)，按 Apache 2.0 许可分发。
