# 呼吸森林 PWA · Preview

呼吸森林首期三设备仿真交互版，面向手机端 PWA 验收。

## 当前能力

- 智能窗户、抽油烟机、空气净化器显示“已接入”；
- 其余设备保留展示，但标记“未接入”并禁用；
- 支持设备详情、手动接管、恢复 Luna 托管；
- 支持窗户“始终关闭”硬约束；
- 支持 Mock 与 Replay 110 两种仿真策略；
- 支持自然语言设备控制、空气状态和精简问答的本地降级链路；
- 支持 Service Worker 离线缓存与主屏幕安装。

## 预览边界

这是纯前端 GitHub Pages 预览版。页面不会包含或读取 DeepSeek、Tavily 或真实设备密钥，因此：

- 不会调用真实 DeepSeek；
- 不会执行真实实时搜索；
- 不会连接 MQTT 或物理设备；
- 所有设备状态均为浏览器本地仿真。

## 手机端安装

1. 使用 Safari 或 Chrome 打开 GitHub Pages 地址；
2. iPhone Safari 点击“分享”；
3. 选择“添加到主屏幕”；
4. 从主屏幕打开“呼吸森林”。

## 发布方式

`main` 分支更新后，由 `.github/workflows/pages.yml` 将 `site/` 目录发布到 GitHub Pages。

