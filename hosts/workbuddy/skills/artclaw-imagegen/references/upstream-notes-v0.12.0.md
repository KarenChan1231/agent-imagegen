审美风格：悬停看封面，位置挪到模型上面

风格下拉现在回答"这个风格长什么样"：

- 鼠标停在任一行上，面板外侧弹出该风格的封面小图（最大 260×220，等比缩放不裁切）。
- 首次大约 1.5 秒（要问平台两次：先找封面 id，再取图），之后读本地缓存，1 毫秒。
- 没有封面的风格、取不到图、没配凭据，都只是不显示缩略图，下拉本身照常能用。

位置也换了：「审美风格」整行移到「模型」上面——先定观感，再定谁画。

内部变化：
- 新增 GET /style/preview（只读，GET/HEAD），把封面缓存在 $DSH_HOME/artclaw-imagegen/previews/ 下复用。
- listStyles 每行的 references 仍是 referenceCount（目录接口不返回 asset id），asset id 按需从 get_library_style 解析。
- 自测增至 36 项，新增缩略图路由的 GET-only 与"没有封面要安静失败"两条。

