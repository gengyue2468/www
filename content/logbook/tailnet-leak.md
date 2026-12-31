---
comment: true
title: ✍✍✍ 内网域名一定要只能通过内网访问
tags: [Net, Web]
date: 2026-12-31
---

为了某些内部服务的安全，我们通常会把一些服务或者什么东西跑在内网里。一个比较流行且好用的方案是通过 [Tailscale](https://tailscale.com/) 这类虚拟组网工具搭建虚拟内网。

但是内网 IP 地址实在不好记，即使 Tailscale 用的是很美观的 CGNAT 段[note: 100.64.0.0/10 这个段]。

聪明的你自然想到，我们有反向代理工具，我们直接反代一下不就行了！可能会写出类似这样的配置，我们是懒狗所以用 Caddy 没意见吧：

```caddy
internal.i.gy.run {
    reverse_proxy my-internal-service:8080
}
```

然后修改 DNS 解析，例如：

```text
internal.i.gy.run.  IN  A  100.100.100.101
```

然后就认为高枕无忧了？

**✍✍✍ 内网域名一定要只能通过内网访问**

反向代理只是一个工具，它本身并不提供访问隔离，尤其是在没有配置任何访问控制 policy 的情况下。你以为你的域名解析到了内网？实际上我们可以让它不解析到内网！

一个典型的方案是修改 hosts[note: 这个方案也曾在中国互联网的某些时期被广泛使用]，例如原本的 DNS 记录是：

```text
internal.i.gy.run.  IN  A  100.100.100.101
```

可以通过修改 hosts，把 internal.i.gy.run 强行解析到公网 IP，例如：

```text
<public_ip>  internal.i.gy.run
```

从 HTTPS 的工作原理来看，这样做完全合理。客户端仍然会使用原来的域名作为 TLS 握手时的 SNI，以及 HTTP 请求中的 Host（在 HTTP/2 和 HTTP/3 中通常是 `:authority`）。只要反向代理监听了对应的公网地址，且没有配置额外的访问限制，它就没有理由拒绝这个请求。

于是我们发现，如果我们把内网域名强行指向 serve 这些内网服务的反向代理服务器的公网 IP，那么就有可能直接通过公网访问这些服务了！

如果你喜欢用 curl，可以利用下面的命令来验证：

```bash
curl --resolve internal.i.gy.run:443:<public_ip> https://internal.i.gy.run
```

如果不怀好意的人恰好知道了这个域名和对应的 `<public_ip>`，那么在反向代理这一层，对它而言，你的内网服务和公网服务就没有任何区别。

**那么如何解决呢？**

一种比较暴力的思路是用 `ufw` 或者 `iptables` 将 80 和 443 端口的访问限制在内网接口，例如：

```bash
sudo ufw insert 1 allow in on tailscale0 to any port 80,443 proto tcp
sudo ufw insert 2 deny in to any port 80,443 proto tcp
sudo ufw status numbered
```

如果你启用了 HTTP/3，别忘了处理 UDP/443 端口：

```bash
sudo ufw insert 1 allow in on tailscale0 to any port 443 proto udp
sudo ufw insert 2 deny in to any port 443 proto udp
```

需要注意的是，Tailscale 默认也会管理自己的 Netfilter 规则，因此最好从公网实际测试一下访问限制是否生效。

但是如果你这台机器上的反向代理同时也要对公网提供服务，那么这个方案就不太适用了。

另一种方案是写一些 policy，限制访问来源，例如：

```caddy
internal.i.gy.run {
    route {
        @not_tailnet not remote_ip 100.64.0.0/10 fd7a:115c:a1e0::/48
        abort @not_tailnet
        reverse_proxy my-internal-service:8080
    }
}
```

这种方案比第一种灵活一些，而且 Caddy 支持通过 snippet 复用配置，我们甚至可以把这部分 policy 单独提取出来：

```caddy
(tailnet_only) {
    @not_tailnet not remote_ip 100.64.0.0/10 fd7a:115c:a1e0::/48
    abort @not_tailnet
}

internal.i.gy.run {
    route {
        import tailnet_only
        reverse_proxy my-internal-service:8080
    }
}
```

当然，我们也可以通过 Caddy 的 `bind` 指令，让内网站点只监听指定的内网 IP 地址：

```caddy
internal.i.gy.run {
    bind 100.100.100.101
    reverse_proxy my-internal-service:8080
}
```

综上我们可以看到，单纯依赖 DNS 解析并不能实现内网服务的访问控制。当然，我们也可以通过 hosts 或 Split DNS 减少内网域名在公网 DNS 中的暴露，但这并不能代替访问控制。如果希望实现基于身份的访问控制，也可以考虑一些零信任方案，一个比较有趣的例子是 [Cloudflare Access](https://www.cloudflare.com/products/cloudflare-access/)