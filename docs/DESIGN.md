# Local AI Gateway 桌面工作台设计规范

更新于 2026-12-23。

## 方向

- 采用第二轮 02「曜黑青」与第三轮纯文字参数。图像创作左边编辑下次提交的草稿，右边只显示当前任务。历史单独浏览。（用户确认）
- 桌面主视口 1440×900。沿用系统无衬线字体和线性图标，先用间距和底色分组。只在表格行、主区域和操作边界加细分隔线。（Agent 推断）

## 品牌资产

- [浏览器标签页和导航](specs/gateway.md#工作台导航)统一显示 Local AI Gateway。桌面侧栏将名称分成两行，导航抽屉用一行。图标使用曜黑底和侧栏同色的薄荷青光圈，小尺寸下保留清晰的中心开口。
- 保留光圈标志，导航在左侧，当前分区有青色侧标。工作台、历史、设置的类别横排，用量直接进入全局统计。（用户确认）
- 图标沿用 Lucide，品牌用 Aperture。窄桌面将分区收进抽屉，关闭后焦点回到菜单按钮。（Agent 推断）

## 语义角色

- 颜色、字号、间距和控件尺寸以 `apps/web/src/styles/base.css` 为准。画布用 `--canvas`，导航用 `--rail`，创作区和列表用 `--paper`，输入底用 `--wash`。主字浅色，薄荷青用于主操作与选中项。（用户确认）
- 正文用 `--text`，次要信息用 `--sub`、`--muted`。主按钮用 `--ink` 配深色 `--on-ink`。错误和风险提示用 `--danger`、`--warn`，同时给出文字。（Agent 推断）
- 标题比正文大一档并加粗，时间、用量与计数用等宽数字。表单和底部工具可局部滚动，提交按钮留在创作栏底部。提示词下方有未显示的文字时，在字数旁提示。键盘焦点有轮廓，选中态另行标记。减少动态时停用旋转与过渡。（Agent 推断）

## 可用组件

- `apps/web/src/layouts/Navigation.tsx` 管理分区、顶栏类别和窄窗抽屉。进入用量时保留类别，切分区后沿用。（用户确认）
- `apps/web/src/features/images/ImageParameter.tsx` 逐行按可用宽度选择文字单选或下拉，只有一个值时标明固定。选项只显示文字，青色下划线标记选中项。（用户确认）
- `apps/web/src/components/Modal.tsx` 负责对话框、关闭与焦点返回。详情字段与 Token 分栏沿用 `apps/web/src/components/RecordDetails.tsx`，保留零值，缺报用长横线。（Agent 推断）

## 样板页面

- 工作台 → 图像。参照 `apps/web/src/features/images/ImageEditor.tsx` 和 `apps/web/src/features/images/Canvas.tsx` 的草稿顺序、任务参数、等比画面与下方工具。（用户确认）
- 历史 → 图像。参照 `apps/web/src/features/images/Gallery.tsx` 的筛选、作品详情和任务入口。主动打开任务才切换到工作台。（用户确认）
- 文本与语音沿用 `apps/web/src/features/modalities/Studio.tsx` 的标题、对话与输入区。列表参照 `apps/web/src/features/modalities/CallHistory.tsx`、`apps/web/src/features/settings/Settings.tsx` 和 `apps/web/src/features/billing/Billing.tsx` 的筛选、状态、表格与行内操作。（Agent 推断）

## 不要做

- 不带入小样图片、演示文案、模型名或默认作品。不在工作台内放历史，不用草稿参数解释已生成的作品。（用户确认）
- 不为页面单独覆盖整套配色。宽表允许在自身容器滚动，页面保持视口宽度。（Agent 推断）
