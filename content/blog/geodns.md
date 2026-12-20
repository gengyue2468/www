---
comment: true
title: "GeoDNS, 是什么？为什么？怎么用？"
date: 2026-12-20
tags: [Net, Web]
summary: 从 GeoDNS 与 Anycast 的区别出发，探讨基于 Bunny Scriptable DNS 的地域分流实践，以及 CNAME Flattening、ECS、CDN 接入与源站访问控制中的一些工程问题。
---

## 什么是 GeoDNS？

参考[这篇文章](https://www.cloudns.net/blog/what-is-geodns-and-how-does-it-work/)，引用下面这段话：

> GeoDNS is a such a system that provides strategically located name servers on different continents and a process of distributing the traffic based on the locations of the queries.

简单来说，GeoDNS 通过灵活的 DNS 解析策略，将用户的请求分发到不同的服务器上。目的可以是降低时延（我想这是最基本的目的），也有可能是负载均衡，或者是为了遵守不同地区的法律法规。

与之类似的一个概念是 Anycast，[^ 泛播，参见 https://en.wikipedia.org/wiki/Anycast] Anycast 是一种网络寻址和路由方法，允许多个网络节点共享同一个 IP 地址。用户的请求会根据网络路由策略被导向相应的节点，通常可以改善访问时延和服务的可用性。不同的是，在互联网中，Anycast 通常通过 BGP 在路由层面实现，而 GeoDNS 则是在 DNS 层面实现的。

一个鲜明的区别是，GeoDNS 可以针对不同地区的用户返回不同的 DNS 解析结果，而 Anycast 旨在通过同一个泛播 IP 地址，利用网络路由策略将请求导向不同的服务器。[^ 这一区别可以说是 GeoDNS 和 Anycast 的本质区别，当然，两种技术并不互斥]

## 为什么用 GeoDNS？

CDN 提供商，例如 [Cloudflare](https://cloudflare.com)，可能是我们最常接触到的 Anycast 网络提供商。通过 Cloudflare 的全球 Anycast 网络，用户的请求会被路由到相应的 Cloudflare 节点，从而改善访问时延和服务的可用性。

不过，BGP 路由策略并不直接以地理距离或者最低时延作为选择路径的依据，因此用户实际接入的节点未必是地理位置上最近的节点。这一过程发生在网络路由层面，普通用户通常无法直接控制其路由策略。[^ 常见的一个情形是面向中国大陆的时候，CF 的 Anycast 网络可能将用户导向 AMS、LAX 或者 SJC 的数据中心，而不是地理位置上更近的 HKG 或 SIN 数据中心]

> 当然，不是所有的 CDN 提供商都利用 Anycast 技术进行流量调度，例如 [Bunny](https://bunny.net) 的 CDN 就采用了基于 GeoIP 的 DNS 解析策略，将用户导向全球各地的 PoP (Point of Presence)。有趣的是，Bunny 的 DNS 服务本身却采用了 Anycast 技术。

GeoDNS 则在 DNS 控制层面上弥补了泛播网络的部分不足。**这里不是说 GeoDNS 可以替代 Anycast，而是说 GeoDNS 可以在 Anycast 的基础上，提供更灵活的 DNS 解析策略。**

例如上面 Sidenote 里提到的情形，在符合条件的情况下，利用 GeoDNS 将中国大陆的访客导向针对中国大陆方向优化的服务器，而海外用户依旧导向 Anycast 网络，貌似就是一个典型的应用场景。

## GeoDNS 怎么用？

前面我用了一些篇幅介绍 GeoDNS 的定义和为什么要用 GeoDNS，我尽量使得前面的篇幅保持简短，也许不够详尽。下面提到了一些具体应用 GeoDNS 的方法和实践，也许在工程学上更有参考价值。

### 找到那个支持 GeoDNS 的 DNS 服务商！

许多著名的 DNS 服务商，例如 [Cloudflare](https://cloudflare.com)，并不在普通的权威 DNS 服务中向用户提供可自由配置的 GeoDNS 解析策略。[^ Cloudflare 的 Load Balancing 等付费产品提供了基于地理位置的流量调度功能，这里主要讨论普通的 DNS 服务]

还有一些著名的 DNS 服务商，例如 [Route53](https://aws.amazon.com/route53/) 提供了 GeoDNS 服务，但需要付费。[^ 参见 https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/routing-policy.html#routing-policy-geo]

也有一些很好的 DNS 服务商，例如 [DNSPod](https://www.dnspod.cn/) 或者 [Huawei Cloud DNS](https://support.huaweicloud.com/intl/en-us/usermanual-dns/dns_01_0001.html) 提供了免费的基础分线路解析服务。[^ 甚至这些中国的 DNS 提供商的一些付费方案，提供了很详细的分线路解析策略，如果感兴趣可以参见各家的文档]

这里我选用 [BunnyDNS](https://bunny.net/dns/) 作为 GeoDNS 的服务商，他们的 Scriptable DNS 特性相当吸引人，在提供了丰富的脚本能力的同时，甚至允许用户自定义 NS 名称服务器。例如执行下面的命令：

```bash
dig +short gengyue.dev NS
```

返回的是一对自定义的 NS 服务器：

```
b.ns.gy.run.
a.ns.gy.run.
```

这很酷，不是么。同时，你的自定义 NS 也可以受益于 Bunny 的 Anycast 网络！

### CNAME 拉平、APEX 和 DNS 标准

这里我想先讨论一个问题，CNAME Flattening（CNAME 拉平）和 APEX 域名。APEX 也就是通常所说的裸域名，准确来说是一个 DNS Zone 的顶点。[^ 在这里插一嘴，在早期的一些 Web 实践中，APEX 域名通常不直接负责对外提供服务，而是通过 HTTP 重定向将用户导向 www 子域名，这种做法至今仍然很常见] 例如你注册了一个域名 `awesome.com`，那么在通常的 DNS 配置中，`awesome.com` 就是 APEX 域名。

通常情形下，我们在利用 GeoDNS 的时候会利用 CNAME 指向另外一个域名，这个域名可能是 CDN 提供商提供的域名，也可能是你自己在其他地方部署的域名。

问题是，CNAME 记录不能直接用于 APEX 域名，因为 DNS 标准规定，CNAME 记录不能与同一名称下的其他普通 DNS 记录共存，而 APEX 域名必须存在 SOA 和 NS 记录。[^ 参见 RFC 1034 和 RFC 2181，https://datatracker.ietf.org/doc/html/rfc2181#section-10.1]

现代的 DNS 服务商也意识到了这个问题，因此提供了 CNAME Flattening（CNAME 拉平）技术，允许你在 APEX 域名上配置类似 CNAME 的记录。不过，这并不意味着 DNS 标准允许在 APEX 上直接发布 CNAME 记录，这只是 DNS 服务商在内部实现的一种机制。[^ 参见 https://www.cloudflare.com/learning/dns/glossary/cname-flattening/]

通常的做法是，DNS 服务商会在后台将 CNAME 指向的域名解析为 A 记录或者 AAAA 记录，然后将相应的地址记录返回给递归解析器。这样，递归解析器就不需要再追踪 CNAME 记录，客户端也可以直接访问 APEX 域名。

但是！在我们 GeoDNS 的场景下，如果 DNS 服务商在执行地域分流策略之前就完成了 CNAME Flattening，并向不同地区的用户返回相同的解析结果，那么 APEX 上的 GeoDNS 就可能失去应有的作用。

一个合理的思路是，CNAME 展平应该发生在 GeoDNS 的解析策略之后。也就是说，GeoDNS 应该先根据查询所携带的地理位置信息选择一个 CNAME 目标，然后 DNS 服务商再将这个 CNAME 目标展平为 A 或 AAAA 记录。

注意，如果希望在 APEX 上实现基于 CNAME 目标的分流，那么选择不同 CNAME 目标和执行 CNAME Flattening 的过程都需要发生在 DNS 服务商内部，而不是客户端。

当然，这里还有一个更加有趣的问题，即使 DNS 服务商正确执行了自身的 GeoDNS 策略，如果在解析 CNAME 目标的过程中没有向下游权威 DNS 传递合适的客户端子网信息，那么下游 CDN 自身的 GeoDNS 策略仍然可能受到影响。[^ 例如 CDN 可能根据执行 CNAME Flattening 的 DNS 服务商的来源 IP，而非实际访客所在的网络，选择相应的 PoP]

Bunny 的 Scriptable DNS 就可以很好地解决前面提到的分流与拉平顺序的问题，我会在下一小节详细介绍。

### Bunny 的 Scriptable DNS

这是一种可编程的 DNS，我们可以通过编写一些超酷的 JavaScript 脚本来实现 GeoDNS 功能。

在实现之前，我调研了一下 [Gcore](https://gcore.com/) 的 GeoDNS 功能，发现他们的 GeoDNS 功能支持根据多个因素来判定分流规则，例如：

- IP / CIDR 匹配
- ASN 匹配
- 国家匹配
- 默认目标

这种具有优先级的 fallback 思路同样适用于 Bunny，并已经通过验证，我们可以通过编写一个简单的脚本来实现根据不同的判定条件选择不同的 CNAME 目标。

有关这里的详细实现可以参见 https://dev.gy.run/geodns，有更加详细的说明和示例代码。

有关这里的代码，我想只需要看几个有意思的片段：

```javascript
const CIDR_RULES = [
    // Add confirmed mainland China prefixes here when needed.
    // { cidr: "192.0.2.10/32", target: "REGION_CN" }
];


/**
 * ASN routing rules.
 * Set noECS to true to apply the rule only when ECS is unavailable.
 */
const ASN_RULES = [
    // China Telecom
    { asn: 4134, target: "REGION_CN", noECS: true },
    { asn: 4812, target: "REGION_CN", noECS: true },
    { asn: 4811, target: "REGION_CN", noECS: true },

    // China Unicom
    { asn: 4837, target: "REGION_CN", noECS: true },
    { asn: 4808, target: "REGION_CN", noECS: true },

    // China Mobile
    { asn: 9808, target: "REGION_CN", noECS: true },
    { asn: 56040, target: "REGION_CN", noECS: true },
    { asn: 56041, target: "REGION_CN", noECS: true },
    { asn: 56046, target: "REGION_CN", noECS: true },
    { asn: 24400, target: "REGION_CN", noECS: true },

    // Education network
    { asn: 4538, target: "REGION_CN", noECS: true }

    // Optional: enable only after confirming affected prefixes.
    // { asn: 4809, target: "REGION_CN", noECS: true },
    // { asn: 9929, target: "REGION_CN", noECS: true },
    // { asn: 17816, target: "REGION_CN", noECS: true }
];


/**
 * Country routing rules.
 * Country codes use ISO 3166-1 alpha-2 format.
 */
const COUNTRY_RULES = [
    { country: "CN", target: "REGION_CN" }
];
```

可见，这里把一些经过确认的网段、大陆运营商的 ASN 前置，然后匹配国家码，最后使用默认目标兜底。这样就可以实现一个比较完善的 GeoDNS 解析策略。

值得注意的是，ASN 本身并不等同于地理位置，一个运营商的 ASN 完全有可能在多个国家和地区广播 IP 网段。因此，在配置 ASN 匹配规则的时候，还是需要结合实际的网络情况来判断，不能简单地认为某个中国运营商的 ASN 下的所有 IP 都位于中国大陆。

哦，注意到这里有一个技术叫做 ECS，EDNS Client Subnet，DNS 客户端子网扩展。[^ 参见 https://en.wikipedia.org/wiki/EDNS_client_subnet 或者 RFC 7871，https://datatracker.ietf.org/doc/html/rfc7871]

它允许递归 DNS 解析器在查询时将客户端的部分子网信息传递给上游 DNS 服务器，从而使上游服务器能够根据更加接近实际访客的地理位置信息返回合适的解析结果。

这是提高 GeoDNS 判断准确性的重要机制，同时也体现了 GeoDNS 相较于 Anycast 的一个劣势，即 GeoDNS 在一定程度上依赖于 DNS 解析器提供的信息。

如果递归解析器没有传递有效的 ECS 信息，或者用户使用了不支持 ECS 的 DNS 解析服务[^ 例如 Cloudflare 的公共 DNS 解析服务 1.1.1.1 通常不会向权威 DNS 服务器发送 ECS 信息，这是出于隐私保护的考虑]，那么权威 DNS 通常只能根据递归解析器的来源 IP 推断用户所在的地区，实际访客就有可能被 GeoDNS 导向不合适的服务器上。

当然，DNS 缓存同样是一个值得考虑的问题。GeoDNS 解析策略发生变化后，递归解析器和客户端可能仍然持有之前的解析结果，因此 DNS 层面的流量调度并不能保证立即生效。

### CDN 的接入和 Cloudflare for SaaS

主流的 CDN 提供商往往提供一个 CNAME 接入方式，例如腾讯的 [EdgeOne](https://cloud.tencent.com/product/edgeone)。

在前面提到 APEX 域名不能直接配置 CNAME 记录，那么是不是意味着 EdgeOne（或者其它 CDN）就不能接入 APEX 域名了呢？

答案是否定的，腾讯聪明的工程师也考虑到了这个问题，在符合 EdgeOne 接入要求的情况下，即使没有对外发布明确的 CNAME 记录，也可以通过正确的地址解析结果完成接入，例如利用 DNS 服务商提供的 CNAME Flattening 功能。[^ 具体的接入要求可以参见 EdgeOne 的官方文档，不建议直接将临时解析得到的 CDN IP 地址长期写死在 A 记录中]

但是 Cloudflare 就不太一样了，普通套餐下的 Cloudflare CDN 通常要求用户将域名的权威 DNS 托管在 Cloudflare，而 Cloudflare 的 Partial (CNAME) Setup 则面向特定的付费套餐。

Alternatively，Cloudflare 提供了一个叫做 [Cloudflare for SaaS](https://developers.cloudflare.com/saas/) 的服务，允许在不使用 Cloudflare DNS 的情况下，将一些域名接入 Cloudflare Anycast 网络。

在通常的 Cloudflare for SaaS 接入方式中，除了完成域名所有权和证书签发相关的验证，客户域名还需要正确地指向相应的 Cloudflare for SaaS 接入目标。

例如，我们有 `saas.com` 托管在 CF，并配置了 Cloudflare for SaaS 所需的相关记录，我们要接入 `saas.awesome.com` 到 SaaS，可以配置类似下面的 CNAME 记录：

```text
saas.awesome.com CNAME saas.com
```

这里的 `saas.com` 就是我们提供给客户域名的 CNAME Target，而 Cloudflare 实际使用的回源地址则由 Fallback Origin 或者 Custom Origin 等配置决定。

一般来说，在没有额外配置 Host Header Rewrite 等规则的情况下，Cloudflare 会携带实际请求域名的 Host 头信息回源，这样大家最喜欢的各种反向代理工具才能根据不同的 Host 正确地处理请求。

聪明的读者想必已经发现了一个重要的问题，那就是前面提到的 APEX 和 CNAME Flattening。

既然 CNAME 已经提前展平了，Cloudflare 看到的就可能只是一个神秘的域名指向了 CF 的 Anycast IP 地址，而不是一个 CNAME 指向了 `saas.com`。这使得 Cloudflare 难以通过常规的 CNAME 接入方式确认客户域名与相应 SaaS Zone 之间的关联，因此不能简单地认为只要把 CNAME 展平为 A 记录，就一定能够完成 Cloudflare for SaaS 的接入。

这也是普通 Cloudflare for SaaS 接入方式的一个比较大的限制。

当然，Cloudflare 也考虑到了这个问题，他们提供了一个叫做 Apex Proxying 的功能，允许客户通过指定的 A 记录将 APEX 域名接入 Cloudflare for SaaS。可惜的是，这并不是普通用户可以免费使用的功能，而是面向 Enterprise 用户的付费附加服务。[^ 参见 https://developers.cloudflare.com/saas/start/advanced-settings/apex-proxying/]

> 在这里很值得提一嘴，这种限制有其合理性。在中文社区中流行着一种所谓的 Cloudflare 优选，其中一些方案利用了 Cloudflare for SaaS 的接入机制，部分使用方式可能违反 Cloudflare 的服务条款，感兴趣的读者可以自行搜索下。

## 总结

综上，我想针对 GeoDNS 的简单应用已经介绍得差不多了，更多高级和有趣的玩法大可以自行探索。

有一些很有趣的问题，例如我在前文提到某些 DNS 解析服务器不支持 ECS，在这种情况下，能否通过合理的 fallback 策略，尽可能让无法准确判断来源的访客使用 CDN 线路兜底？

反向思考下还可以引出另外一个问题，设想一个场景，面向中国大陆解析到一个优化过的源站，而海外套 CDN，但是你永远保证不了海外访客不会故意 resolve 到面向中国大陆的源站上。

例如，在知道源站 IP 地址的情况下：

```bash
curl --resolve awesome.com:443:<cn_ip> https://awesome.com/
```

就可以轻而易举地绕过我们精心构筑的 GeoDNS 解析策略。

这种情况下，源站如何保证安全呢？

这就是 DNS 层面无法解决的问题了，这就是应该在反向代理层面思考的问题了。[^ 我的思路是利用 GeoIP 和一种类似零信任的访问控制策略，允许符合地域策略的直连请求，同时对来自 CDN 的回源请求进行独立的身份校验。对于维护公开回源网段的 CDN，可以结合来源 IP 和特定 X-Secret 校验来限制访问；对于不维护公开回源网段的 CDN，则可以依靠通过 HTTPS 传递的高强度回源密钥等机制完成校验。规范点说，就是由 CDN 携带回源认证标头，并在反向代理端完成校验，其余来自**错误的地方**且未通过认证的请求直接拒绝。当然，仅仅依靠 CDN 网段也不能证明请求一定来自自己的 CDN 配置]

当然，这种方案也有其局限性，例如它无法阻止针对公开源站 IP 的网络层 DDoS 攻击，也无法完全避免访客通过符合地域策略的代理服务器访问源站。

不过想必更多人在利用 GeoDNS 实现多线路分流的时候，应该都会选择接入不同的 CDN，而不是自己维护一个 CDN 类似物，这也是 CDN 和 GeoDNS 的一个很有趣的结合点。

最后的最后，如果你想参考下 Bunny 的 Scriptable DNS 的 GeoDNS 实现，可以参见 [https://dev.gy.run/geodns](https://dev.gy.run/geodns)，源码可以参见[https://github.com/gengyue2468/geodns](https://github.com/gengyue2468/geodns)
