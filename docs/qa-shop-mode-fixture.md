# Fixture: is this shop a server shop or a device shop?

The screens that show money ask one question first: **is this shop linked to a
server?** The answer is the stored link (`notqa.supa.shop.v1`), not whether a
session happens to sit on the device. An old session left over from a previous
shop must not turn a device shop into a server screen, and an expired session
must not turn a server shop back into a device screen.

## The two ids are deliberately different

| | value |
|---|---|
| device shop id (the local ledger) | `shop-device-qa` |
| server shop id (the link) | `shop-server-qa` |

They are never equal, so a screen that mixes them up shows the wrong one in the
first line of the report or in the shop name.

## The four states to test

All of them start from the same device data: open the app, log in as the shop
owner on the device (`ادخل كصاحب المحل`), then apply the rows below in the
browser console and reload.

| # | what it proves | localStorage |
|---|---|---|
| 1 | device shop, no session | `notqa.supa.shop.v1` **absent**, `notqa.supa.session.v1` **absent** |
| 2 | device shop, stale session (must stay a device shop) | `notqa.supa.shop.v1` **absent**, `notqa.supa.session.v1` = a session for `shop-server-qa` |
| 3 | server shop, live session | `notqa.supa.shop.v1` = `"shop-server-qa"`, `notqa.supa.session.v1` = a session |
| 4 | server shop, session gone (must stay a server shop, signed out) | `notqa.supa.shop.v1` = `"shop-server-qa"`, `notqa.supa.session.v1` **absent** |

A session is the object the app stores after sign-in:

```js
localStorage.setItem('notqa.supa.session.v1', JSON.stringify({
  accessToken: 'qa-token', refreshToken: 'qa-refresh',
  expiresAt: Date.now() + 86400000, user: { id: 'qa-user', email: 'qa@notqa.test' },
}));
```

## What each screen must do

| state | التقارير | الورديات | لوحة المبالغ |
|---|---|---|---|
| 1 device, no session | device reports | device shifts | device numbers, labelled «من الجهاز» |
| 2 device + stale session | **device reports** | **device shifts** | device numbers, labelled «من الجهاز» |
| 3 server + session | server reports | server shifts | server numbers |
| 4 server, no session | «سجّل دخول من تاب السيرفر الأول» — no device report, no Excel/print | same panel, no «افتح وردية» | numbers «—», copy and export closed |

States 2 and 4 are the ones that were wrong before: the screen followed the
session instead of the link, so a device shop with an old session was refused,
and a server shop with an expired session quietly showed the device ledger.
