---
title: About
description: 关于 gengyue，以及本站的构建与出版信息
---

::::: tabs view
:::: tab-item Introduction {#introduction}
我目前就读于 [华中科技大学](https://hust.edu.cn) [计算机科学与技术专业](https://cs.hust.edu.cn/)，是**大二**的小东西。[冰岩作坊](https://www.bingyan.net/) 前端组成员

~~可能是~~自托管爱好者，有一些公开的或者非公开的服务。使用 Docker Compose 编排

有一个~~很大~~的 tailnet [^ 这是一种 SDN 组网技术，基于 Wireguard 和 UDP 穿透。在特定 NAT 类型或有 IPv6 的场景下，组网效果还算不错，但是可能会被封 UDP 或 UDP QoS]内网，有很多小鸡，参见[探针](/network?tab=vps)

~~可能~~在鞭策 Agent 工作，例如：

```mermaid
flowchart LR
    H[Human] -->|Assign task| A[Agent]

    A -->|Delegate| S1[Subagent A]
    A -->|Delegate| S2[Subagent B]
    A -->|Delegate| S3[Subagent C]

    S1 -->|Report results| A
    S2 -->|Report results| A
    S3 -->|Report results| A

    A -->|Report results| H

    H -->|Looks terrible.<br/>Do it again.| A

    A -->|Human is unhappy.<br/>TRY HARDER.| S1
    A -->|Human is unhappy.<br/>TRY HARDER.| S2
    A -->|Human is unhappy.<br/>TRY HARDER.| S3
```

欢迎找我聊天，我的信箱是 admin [at] gy [dot] run，我的 GitHub 首页是 [https://github.com/gengyue2468](https://github.com/gengyue2468)
::::
:::: tab-item Colophon {#colophon}
此页面使用 [Bun](https://bun.com/) 和 [TypeScript](https://www.typescriptlang.org/) 构建，部署在 [DigitalFyre](https://console.digitalfyre.com/aff.php?aff=50) 的 VPS 上。

所有博文使用 **Markdown** 格式撰写，使用 `markdown-it` 渲染。部分 Web Components 使用 **Lit** 框架开发。

排版与字体：

- Tufte CSS
- ET Book [note: ET Book 是 Edward Tufte 将 Bembo 数字化后公开发布的字体， 也是 Tufte CSS 默认使用的正文字体。]
- Source Han Serif
- IBM Plex Mono

本网站利用自托管的 Umami [note: Umami 统计页面访问和性能指标，收集未捕获的浏览器错误及堆栈，并采集部分点击和滚动数据用于热力图。错误信息会尽力脱敏，但仍可能包含敏感内容。不使用第三方 Cookie，也不会进行跨站追踪。]进行数据统计。无第三方广告或追踪脚本。

网站源码可在 [GitHub](https://github.com/gengyue2468/www) 上找到。

_Last updated: 2027-01-01 HKT._
::::
:::::
