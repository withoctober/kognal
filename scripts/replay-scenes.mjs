// Each action changes the recorded DOM just before its corresponding analytics
// event. Times are relative to this page, in seconds.
const home = {
  path: '/',
  title: 'Kognal Studio · 首页',
  duration: 7.8,
  frames: [
    [0, '创意工作台', '让图片轻一点', '保留清晰细节，让网页加载更快。', '打开图片压缩工具'],
    [7.3, '在线工具', '图片压缩', '支持 JPG、PNG 和 WebP 格式。', '正在打开…', '选择图片工具'],
  ],
}
const compress = {
  path: '/tools/image-compressor',
  title: '在线图片压缩',
  duration: 36.4,
  frames: [
    [0, '图片压缩', '选择一张图片', '单张文件最大 20 MB', '选择图片'],
    [4.6, '原始文件 · JPG', 'lake-view.jpg', '3840 × 2160　·　2.40 MB', '调整画质', '上传图片'],
    [9.2, '压缩设置', '画质  82%', '预计 680 KB　·　保留原始尺寸', '开始压缩', '调整压缩质量'],
    [12.8, '正在压缩', 'lake-view.jpg', '正在优化细节，请稍候…', '处理中…', 'tool_started'],
    [15.6, '已节省 72%', '压缩完成', '2.40 MB　→　680 KB', '导出图片', '压缩完成', 'auto'],
    [30.4, '已保存到本地', 'lake-view.jpg', '3840 × 2160　·　680 KB', '处理下一张', 'image_exported'],
  ],
}
const retry = {
  path: compress.path,
  title: compress.title,
  duration: 41.7,
  hue: -53,
  frames: [
    compress.frames[0],
    [3.9, '无法上传', '文件超过限制', 'coast.png 为 26 MB，请选择小于 20 MB 的文件。', '重新选择', '文件过大'],
    [14.1, '原始文件 · PNG', 'coast-small.png', '2000 × 1500　·　6.12 MB', '开始压缩', '重新上传'],
    [19.8, '正在压缩', 'coast-small.png', '正在转换为 WebP 格式…', '处理中…', 'tool_started'],
    [24.3, '已节省 85%', '压缩完成', '6.12 MB　→　918 KB', '下载 WebP', '压缩完成', 'auto'],
    [37.2, '下载完成', 'coast-small.webp', '2000 × 1500　·　918 KB', '处理下一张', 'download'],
  ],
}
const templates = {
  path: '/templates',
  title: '浏览设计模板',
  duration: 16.5,
  frames: [
    [0, '模板库', '探索灵感', '为旅行、生活和品牌故事找到合适的封面。', '筛选旅行模板'],
    [5.4, '旅行 · 12 个结果', '落日与山谷', '竖版海报　·　1080 × 1440', '预览模板', '筛选旅行模板'],
    [13.2, '旅行 · 竖版海报', '落日与山谷', '免费模板　·　可自定义文字和配色', '使用此模板', '预览模板'],
  ],
}
const poster = {
  path: '/templates/social',
  title: '编辑旅行海报',
  duration: 53.2,
  frames: [
    [0, '海报编辑器', '落日与山谷', '1080 × 1440　·　竖版', '换个配色'],
    [7.1, '主题色 · 暮色', '落日与山谷', '已应用暮色渐变', '编辑标题', '切换配色'],
    [26.5, '标题已更新', '周末去看海', '已自动保存到草稿箱', '导出海报', '编辑海报标题'],
    [42.2, '导出设置', '选择文件格式', 'PNG　·　原始尺寸　·　1.6 MB', '确认下载', '打开导出设置'],
    [49.6, '已保存到本地', 'weekend.png', '1080 × 1440　·　1.6 MB', '继续编辑', 'download'],
  ],
}
const pricing = {
  path: '/pricing',
  title: '选择套餐',
  duration: 25.6,
  frames: [
    [0, '按月订阅', 'Studio Pro', '¥39 / 月　·　批量处理和高清导出', '查看年付价格'],
    [11.2, '按年订阅 · 省 25%', 'Studio Pro', '¥349 / 年　·　随时取消', '免费试用 7 天', '切换年付'],
    [24.7, '限时试用', '试用 Studio Pro', '注册后即可解锁全部高级模板。', '正在跳转…', '选择试用'],
  ],
}
const signup = {
  path: '/signup',
  title: '注册 Studio 账号',
  duration: 31.3,
  frames: [
    [0, '创建账号', '欢迎加入', '使用邮箱注册，保存你的设计。', '填写邮箱'],
    [4.3, '电子邮箱', '创建账号', '••••••••@••••.•••', '发送验证码', '填写邮箱'],
    [8.9, '验证邮箱', '输入验证码', '验证码已发送至遮罩邮箱', '验证并注册', '发送验证码'],
    [20.6, '验证码', '确认注册', '●　●　●　●　●　●', '验证并注册', '输入验证码', 'auto'],
    [23.8, '提交中', '正在验证', '即将打开你的工作台…', '请稍候', 'form'],
    [25.2, '注册成功', '欢迎使用 Studio', '你的 7 天试用已开始。', '进入工作台', 'signup_success', 'auto'],
  ],
}
const article = {
  path: '/blog/design-guide',
  title: '如何优化网页中的图片',
  duration: 76.3,
  frames: [
    [0, '设计指南　/　阅读 3 分钟', '让网页图片加载更快', '从选择格式到压缩导出，三个步骤减少首屏等待。', '开始阅读'],
    [5.2, '01　选择格式', '照片适合 WebP', '同样的画面，WebP 通常能比 JPEG 占用更少的空间。', '继续阅读', '阅读格式建议'],
    [23.4, '02　调整尺寸', '按显示宽度导出', '宽度为 600 像素的展示区，通常只需要两倍宽的图片。', '继续阅读', '阅读尺寸建议'],
    [49.9, '03　对比画质', '在原图和预览间切换', '检查文字边缘和暗部细节，再选择合适的压缩比例。', '试试图片压缩', '阅读压缩建议'],
    [75.8, '在线工具', '开始体验', '无需注册，直接上传第一张图片。', '正在打开…', '前往压缩工具'],
  ],
}
const docs = {
  path: '/docs/quickstart',
  title: '快速入门 · 图片 API',
  duration: 67.2,
  frames: [
    [0, '开发文档　/　快速入门', '接入图片处理 API', '通过一个 HTTP 请求批量处理项目中的图片。', '查看请求示例'],
    [8.1, '步骤 1　上传图片', 'POST /images', '选择图片文件，并指定输出格式为 WebP。', '复制请求示例', '展开示例'],
    [12.8, '已复制到剪贴板', 'POST /images', '可以在自己的开发环境中运行请求。', '查看响应示例', '复制代码'],
    [44.7, '步骤 2　处理结果', '200 OK', '读取返回的图片尺寸、文件大小和下载地址。', '在 GitHub 查看示例', '查看响应示例'],
    [63.2, '示例项目', 'Studio Examples', '已在新标签页打开 GitHub。', '返回文档', 'outbound'],
  ],
}
const leave = (page, duration) => ({ ...page, duration, frames: page.frames.filter(([at]) => at < duration) })
const readLater = { ...docs, duration: 318.5, frames: docs.frames.map(([at, ...rest]) => [at > 40 ? at + 249 : at, ...rest]) }

const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' })

// Visits end at local midnight. Move a crossing demo back by its duration.
export function journeyTiming(start, pages) {
  const duration = pages.reduce(
    (ms, page) => ms + Math.round(page.duration * 1000),
    0,
  )
  const local_date = day.format(start)
  const first_ms = day.format(start + duration) === local_date ? start : start - duration
  return { first_ms, local_date }
}

// Minutes ago, client, region, referrer, pages in navigation order.
export const journeys = [
  [2, 'mac', 'CN', 'Google', home, compress],
  [8, 'iphone', 'JP', 'Instagram', templates, poster],
  [19, 'android', 'SG', 'Bing', retry],
  [37, 'windows', 'US', 'GitHub', docs],
  [56, 'mac', 'GB', '直接或未知', pricing, signup],
  [83, 'iphone', 'TW', 'Google', leave(article, 18.5)],
  [136, 'linux', 'DE', 'ChatGPT', article, compress],
  [216, 'tablet', 'CA', 'Pinterest', templates, leave(poster, 31.4)],
  [340, 'windows', 'AU', 'Google', home, leave(compress, 6.8)],
  [645, 'android', 'IN', '直接或未知', pricing, leave(signup, 15.2)],
  [1182, 'linux', 'US', 'GitHub', readLater],
  [1753, 'iphone', 'CN', '直接或未知', leave(templates, 4.3)],
]
export const clients = {
  mac: ['桌面端', 'Chrome', 'macOS', 1440, 838],
  windows: ['桌面端', 'Edge', 'Windows', 1366, 768],
  linux: ['桌面端', 'Firefox', 'Linux', 1536, 864],
  iphone: ['手机', 'Safari', 'iOS', 390, 844],
  android: ['手机', 'Chrome', 'Android', 412, 915],
  tablet: ['平板', 'Safari', 'iPadOS', 820, 1180],
}
