# 第三方软件与源码

MailPilot 的集成代码以 GNU GPL v3 发布，完整文本见 LICENSE。

| 组件 | 来源及说明 |
| --- | --- |
| Chatbox Community Edition 1.20.3 | GPL-3.0。桌面主进程、预加载模块和渲染界面均从固定源码编译。发行页另附实际编译输入的源码 ZIP。[上游提交](https://github.com/chatboxai/chatbox/tree/d3cd0ad1e6a1127bbbf3991bb5296c181f4cbdeb) |
| Electron 44.7.0 | 采用 PagePilot 参考部署使用的 Windows x64 宿主版本。MIT 及 Chromium 第三方许可保留于 Browser/LICENSE、Browser/LICENSES.chromium.html。[Electron](https://github.com/electron/electron/releases/tag/v44.7.0) |
| CPython 3.12.10 Windows embeddable | PSF 及随附第三方许可见 Runtime/LICENSE.txt。[CPython](https://www.python.org/downloads/release/python-31210/) |
| pywin32 311、regex 2025.11.3 | 原许可随模块保留于 Runtime/Lib/site-packages。二进制下载地址和 SHA-256 见 scripts/runtime-lock.json。[pywin32](https://github.com/mhammond/pywin32) · [regex](https://pypi.org/project/regex/2025.11.3/) |
| JavaScript 依赖 | Chatbox 使用上游 pnpm 锁。独立宿主的运行依赖锁在 chatbox/package-lock.json。发行包 licenses/npm/packages.json 列出依赖版本及对应许可文件，包含构建工具。 |
| Office.js | 新版 Outlook 任务窗格在运行时从 Microsoft 官方 CDN 加载。[Microsoft 文档](https://learn.microsoft.com/en-us/office/dev/add-ins/develop/referencing-the-javascript-api-for-office-library-from-its-cdn) |
| DOMPurify 3.4.18 | 阅读窗在隔离的邮件文档中显示经清理的 HTML。MPL-2.0 或 Apache-2.0，运行文件及许可证位于 Desktop/node_modules/dompurify。[上游项目](https://github.com/cure53/DOMPurify) |
| OOXML Viewer 与 legacy-office 0.90.1 | 本地 Word、Excel、PowerPoint 排版与旧版格式读取。MIT，随包附 LICENSE 及 THIRD_PARTY_NOTICES.md。[上游项目](https://ooxml.silurus.dev/) |
| DocSharp.Binary 0.21.0 | 本机读取二进制 DOC 并写出供预览的 DOCX。Doc 模块从固定源码编译，修正末尾表格的行、单元格边界。Common 模块来自经 SHA-256 校验的 NuGet 包。MIT 与 b2xtranslator 的 BSD 许可见发行包 licenses 目录。[固定源码](https://github.com/manfromarce/DocSharp/tree/7c996f8f6934139d4a4a698963baeb59fd8d60df) |
| Office Oxide WASM 0.1.8 | 为部分旧版 Office 文档提取可阅读内容。MIT 或 Apache-2.0，随包附两份许可。[项目与版本](https://www.npmjs.com/package/office-oxide-wasm/v/0.1.8) |
| PDF.js 6.5.438 | PDF 分页渲染。Apache-2.0，随包保留 PDF.js、字体、色彩配置及解码器的许可。[上游项目](https://github.com/mozilla/pdf.js) |
| Marked 18.2.1 | Markdown 解析，结果经 DOMPurify 清理后显示。MIT。[上游项目](https://github.com/markedjs/marked) |

## Chatbox 集成差异

源码准备脚本只对指定上游提交执行。公开版标签的锁文件残留未发布组件，脚本仅校正 importer，使解析版本和完整性校验沿用上游锁。公开源码缺少 GitHub Copilot 定义、供应商 OAuth 的 IPC 实现、商业版脚本工具和错误信息翻译器，对应入口已在构建时处理。API 密钥供应商及原 MCP 客户端仍走上游实现。邮件助手按窗口启动与退出，随 MailPilot 一起更新。宿主使用原产品名和版本，浏览器标记反映随包的 Electron 版本。

相关源码包括 [OpenAI 供应商](https://github.com/chatboxai/chatbox/blob/d3cd0ad1e6a1127bbbf3991bb5296c181f4cbdeb/src/shared/providers/definitions/models/openai.ts)、[请求适配器](https://github.com/chatboxai/chatbox/blob/d3cd0ad1e6a1127bbbf3991bb5296c181f4cbdeb/src/renderer/utils/request.ts)和 [Chatbox 服务请求](https://github.com/chatboxai/chatbox/blob/d3cd0ad1e6a1127bbbf3991bb5296c181f4cbdeb/src/shared/request/request.ts)。
