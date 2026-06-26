# 跨时区空闲时间实时协作

一个支持多人实时填写的跨时区空闲时间统计网页。同一个房间链接里的成员会实时同步修改，并自动统计所有人共同有空的时间。

## 本地运行

```bash
npm start
```

打开：

```text
http://localhost:3000/?room=team
```

同一房间使用同一个 `room` 参数，例如 `?room=team`。

## 让不同 Wi-Fi 的人使用

需要部署到公网。推荐用 Render：

1. 把这个项目上传到 GitHub。
2. 打开 https://render.com，新建 `Web Service`。
3. 选择这个 GitHub 仓库。
4. Render 会读取 `render.yaml`，使用以下配置：
   - Build Command: `npm install`
   - Start Command: `npm start`
5. 部署完成后，Render 会给你一个 HTTPS 地址。
6. 把房间链接发给其他人：

```text
https://你的-render-网址/?room=team
```

所有打开同一个 `room` 的人都会实时同步。

## 数据说明

服务会把房间数据保存到运行目录里的 `rooms.json`。在 Render 免费服务上，服务重启后磁盘数据可能不会长期保留；如果你需要长期保存历史房间，需要接入数据库，比如 Supabase、Firebase 或 Postgres。
