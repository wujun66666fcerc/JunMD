# JunMD

一款面向 **Windows 11 x64** 的本地 Markdown 阅读器和编辑器。把散落的 `.md` 文件拖进文档库，双击正文就能在原处修改。想把一段带图的说明发给别人，可以把文字和图片一起选中、一次粘贴。

**[下载最新版](https://github.com/wujun66666fcerc/JunMD-Releases/releases/latest)** · [使用说明](docs/使用说明.md) · [版本记录](https://github.com/wujun66666fcerc/JunMD-Releases/releases) · [反馈问题](https://github.com/wujun66666fcerc/JunMD/issues) · [MIT 许可](LICENSE)

| 功能 | 可以怎样用 |
| --- | --- |
| **图文混合粘贴** | 把网页图文贴进笔记，或把配图和前后几段话一起复制到聊天框。 |
| **拖拽式管理** | 多选文件拖入分类，拖到行间调整顺序。库内归类不移动磁盘原件。 |
| **原位编辑** | 双击段落直接续写，可开启中英文括号自动补全。拖动图片和公式换位置，拖角标调整大小。 |
| **分栏与批注** | 一边核对资料一边写作，在页边记下心得。需要分享时导出 PDF、Word 或单文件 HTML。 |

![双击补写湖畔手记，再把拍摄清单和日出时间表分别放进右侧的上下两栏](docs/screenshots/demo.gif)

## 从整理资料到分享图文

下面录自 JunMD 的新手引导。把三篇骑行资料拖进文档库，将装备清单归到「周末出行」，再连同照片一起复制两句话。右侧会演示网页附件和聊天图文混排两种效果。

![从拖入三篇文档、拖动归类到框选图文，切换网页对话和聊天应用的粘贴预览](docs/screenshots/mixed.gif)

### 图文混合粘贴

- **把资料贴进来。** 双击正文定位，按 `Ctrl+V` 粘贴网页图文、截图或图片文件。也可以一次拖入多张本机图片，拖到段落之间或表格单元格里。
- **把图文一起带走。** 框选文字和图片，按 `Ctrl+C`，保持 JunMD 运行，在目标输入框按一次 `Ctrl+V`。普通复制不带私人心得。想保留 Markdown 语法，用 `Ctrl+Shift+C`。
- **按目标应用显示。** 支持图文混排的微信版本可以按原顺序插入。粘贴到 ChatGPT、Gemini 网页版或 Codex 桌面版等把图片当作附件的输入框时，文字中的「〔图 1〕」会标出图片原来的位置。实际效果取决于对方的粘贴支持。

如果只出现图片，先等正文出现再切换窗口。仍缺文字时，可在原选区右键选择「选择性复制… → 仅复制文字」。JunMD 不会替你发送消息。[查看兼容性、剪贴板和图片存放说明](docs/使用说明.md#截图与复制)

### 拖拽式管理

从资源管理器把 Markdown 文件拖到左侧分类。按住 `Ctrl` 或 `Shift` 多选，抓住任意选中项就能整组移动。拖到文件夹名称上归类，拖到两行之间排序，浅绿色预览会显示松手后的层级和位置。放错了可以点「撤销移动」。

分类和排序只调整文档库。**给文件改名会同步修改磁盘原件**，从文档库移除则会保留原件。[了解文档库和原件的关系](docs/使用说明.md#组织原件)

## 安装与上手

1. 下载 [JunMD 1.9.3 安装包](https://github.com/wujun66666fcerc/JunMD-Releases/releases/download/v1.9.3/JunMD-Setup-1.9.3-x64.exe)。发布页同时提供 [SHA-256 校验文件](https://github.com/wujun66666fcerc/JunMD-Releases/releases/download/v1.9.3/JunMD-Setup-1.9.3-x64.exe.sha256)。安装包暂无 Windows 代码签名，请从官方发布页获取。
2. 运行安装包，选择「快速安装」或指定目录。运行需要 .NET Framework 4.8 和 Microsoft Edge WebView2 Runtime。缺少合适的 WebView2 时，安装向导会联网补装。
3. 按 `Ctrl+O` 打开本地文档，或按 `Ctrl+N` 新建。双击正文开始写作，再双击回到阅读并保存。首次启动的交互引导可以用示例文档练习这些操作。

升级时先保存并退出旧版本，沿用原目录安装即可。安装版默认检查官方更新，可以在「设置中心 → 关于与更新」关闭。更新前会验证清单签名、安装包版本和 SHA-256。

在文档库点「多选」即可批量复制、删除或加入[坚果云同步](docs/使用说明.md#云端同步)。在「设置中心 → 云端同步 → 云端文档」中可以分别管理本机文件和云端副本。在另一台电脑连接同一目录，就能沿用原来的分类，接着上次的位置阅读和编辑。支持同步笔记和标签。最后一台电脑删除原件后，可在 7 天内恢复。请将各台电脑都更新到 1.9.3 或以上版本。

## 界面实录

### 给原文做批注

选中一句话，用荧光笔高亮或用记号笔划线，再把想法写在页边。点击右侧大纲跳到章节，按 `Ctrl+Shift+F` 可以跨文档搜索正文、摘录、心得和标签。标记和心得保存在本地工作区，原始 Markdown 里不会多出批注语法。

![浅色主题下的文档库、左右页边心得和章节大纲](docs/screenshots/reading.png)

### 对照源码和排版

在「设置中心 → 常规 → 双击编辑方式」选择「源码对照模式」，左侧输入 Markdown，右侧同步预览。可以检查公式、代码高亮和 Mermaid 图表，也可以随时切回单栏原位编辑。

![深色主题下对照 Markdown 源码与公式、Python 代码和 Mermaid 流程图](docs/screenshots/source.png)

### 同时阅读多篇文档

点「左右分栏」，在右栏打开另一篇文档，再点「上下分栏」。每个分区单独记住阅读位置，拖动栏头可以交换位置。下图把拍摄清单和日出时间表放在手记旁边，便于边查边写。

![暖黄主题下左栏显示手记，右侧上下分栏显示清单和时间表](docs/screenshots/panes.png)

## 常用操作

| 操作 | 默认快捷键 |
| --- | --- |
| 切换阅读与编辑 | `Ctrl+E` |
| 保存 / 另存为 | `Ctrl+S` / `Ctrl+Shift+S` |
| 查找 / 替换 | `Ctrl+F` / `Ctrl+H` |
| 插入文档或章节内链 | `Ctrl+K` |
| 后退 / 前进 | `Alt+←` / `Alt+→` |
| 专注阅读 | `F11` |
| 导出 PDF、Word 或单文件 HTML | `Ctrl+P` |

[导出文档](docs/使用说明.md#导出文档)默认只带正文。需要分享读书笔记时，勾选「包含心得笔记和标记」。Word 里的文字、表格、代码和公式可以继续编辑。

## 文件与备份

- 新建文档保存在安装目录的 `UserData` 下。顶部新建默认放入 `Home`，在分类中右键新建则放入相应子目录。改名或拖动分类会同步整理其中新建的文档。外部导入和另存的文件保留在原位置。「从文档库移除」和卸载都会保留磁盘原件。
- 工作区位于 `%LOCALAPPDATA%\JunMD`，包含标签、批注、阅读位置和未保存的内容。备份前先保存并退出，再一起备份工作区、Markdown 原件和附件。
- 本地文档可以离线编辑。官方更新检查只读取公开版本清单，不上传正文或批注。文档内的远程图片加载时会访问其来源网站。

## 从源码运行

在 Windows 11 x64 上准备 Node.js 24、npm、Windows PowerShell 和上面列出的运行环境。下载 [对应版本源码](https://github.com/wujun66666fcerc/JunMD/releases/tag/v1.9.3) 解压，或克隆本仓库。在项目根目录运行以下 PowerShell 命令。

```powershell
npm.cmd ci --cache .build/npm --no-audit --no-fund
npm.cmd test
npm.cmd run build
.\.build\app\JunMD.exe
```

首次构建会下载并校验固定版本的 WebView2 SDK。界面由 React、TypeScript 和 esbuild 构建，C# 桌面宿主使用 .NET Framework 编译器。运行时无需启动开发服务器。

| 目录 | 内容 |
| --- | --- |
| [src](src/) | 编辑器、阅读视图、文档库和导出功能 |
| [desktop](desktop/) | WebView2 宿主、文件读写、剪贴板和更新校验 |
| [installer](installer/) | Inno Setup 安装脚本和版本说明 |
| [tests](tests/) | 单元测试、隔离样稿和桌面回归测试 |

构建后可运行 `node tests/panes.mjs` 验证分栏。桌面测试默认使用独立配置，在独立 Windows 桌面运行。部分完整回归用例会访问系统剪贴板或启动安装程序，请在专用测试环境运行。需要真实前台输入的专项可在专用环境临时设置 `JUNMD_TEST_ISOLATE=0`。自行试用时可为启动进程设置 `JUNMD_PROFILE`，指定单独的工作区目录。

## 反馈与许可

欢迎通过 [Issues](https://github.com/wujun66666fcerc/JunMD/issues) 提交问题或功能建议。请附上应用版本、复现步骤和预期结果，使用可公开的最小样稿，截图前隐藏私人路径和笔记。提交代码前请运行相关测试。

[JunMD](https://github.com/wujun66666fcerc/JunMD) 提供源码和版本标签，[JunMD-Releases](https://github.com/wujun66666fcerc/JunMD-Releases) 提供 Windows 安装包、校验文件和更新清单。两个仓库使用相同版本号。

JunMD 采用 [MIT 许可证](LICENSE)。第三方依赖沿用各自的许可证，构建产物中的 `ThirdParty.txt` 汇总了随程序分发的相关声明。
