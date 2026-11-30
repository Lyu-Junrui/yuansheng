# 原声转写

在 Windows 上双击「启动原声.cmd」。批量选择或拖入音频和视频，点击「开始转写」。在队列中选择文件即可预览，点击「导出 TXT」输出当前文件，或从队列右上方批量导出。

TXT 每行包含媒体内的起止时间、说话人编号和该段文本。编号在单个文件内按首次出现排序。重叠时会标记涉及的说话人。重叠段使用原始混合音轨转写，归因与时间均来自模型推断。

应用使用 FFmpeg 提取第一条音轨，sherpa-onnx 区分说话人，Qwen3-ASR 1.7B 生成文字。转写模型只监听本机回环地址，一轮队列处理完毕后退出。队列与文本保存在 Electron 用户数据目录。

## 本机依赖

- Electron 45.5.0 和 FFmpeg Windows 9.1 Essentials 位于项目的 .local 目录。
- sherpa-onnx 2.0.3、Pyannote segmentation 3.0 和 3D-Speaker ERes2Net 模型位于 .local。
- 默认从上一级目录的 .asr 读取已部署的 llama.cpp 和 Qwen3-ASR 权重，使用 Vulkan1。可通过 YUANSHENG_ASR_DIR 和 YUANSHENG_DEVICE 指定位置与设备。

## Windows 安装版

双击 `dist/Yuansheng-Setup-1.0.0-x64.exe`。安装包支持 Windows 11 x64，自带离线模型，约需 3.3 GB 可用磁盘空间。安装程序为当前用户安装应用到 `%LOCALAPPDATA%\Yuansheng\Installed`，并添加「原声转写」开始菜单入口。可以在 Windows「设置 → 应用 → 已安装的应用」中卸载。卸载保留 `%LOCALAPPDATA%\Yuansheng\Profile` 中的任务和文字稿，该目录也供便携版使用。

安装版未做 Authenticode 签名。安装程序支持 `/S` 静默安装。

## Windows 单文件便携版

直接运行 dist/原声转写-便携版.exe。适用于 Windows 11 x64，首次运行会展开内置组件和模型到 %LOCALAPPDATA%\Yuansheng\Runtime，约需 3.3 GB 可用磁盘空间。后续启动复用缓存。队列和文字稿保存在 %LOCALAPPDATA%\Yuansheng\Profile。换电脑时只需要复制 EXE 即可启动；已有任务和文稿可以通过 TXT 导出带走。

便携版自动选择显存充足的 Vulkan 设备，优先选择独立显卡。没有合适设备时使用 CPU。可以将 YUANSHENG_DEVICE 设置为 none 强制使用 CPU。便携版未做 Authenticode 签名。

## 重新构建

在项目目录运行 `node portable/build.cjs --installer` 构建安装版，或运行 `node portable/build.cjs` 构建便携版。脚本调用 Windows 自带的 .NET Framework x64 C# 编译器。构建依赖现有 `.local` 和上级 `.asr` 中的组件、模型与第三方许可文本。
