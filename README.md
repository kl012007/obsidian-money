# Kese for Obsidian

Your money in Obsidian: income, spending, accounts and credit cards, with budgets and a chart of where it all flows. *Kese* is Turkish for *purse*.

![The overview](docs/overview.png)

- **Adding is quick:** type the amount, tap a category and an account, done.
- **Cash, bank accounts, debit cards and credit cards.** Every entry belongs to one of them. A debit card spends from its bank account.
- **Credit cards** with debt, limit, statement day, due day, minimum payment and all statements. Instalments (*taksit*) are spread over the statements they belong to.
- **Flow chart** from income to groups and categories, with what is left over, as planned or as it happened.
- **Budgets** for each category and month. What is left can move on to the next month.
- **Repeating entries**, such as salary, rent and subscriptions.
- **Several currencies.** They are never added up without a rate that you enter.
- **Import and export** as CSV, for example from your bank's website.
- **Sync with your other devices** over your own Wi-Fi, with [LAN Link](https://github.com/kl012007/obsidian-lan-link). No account or server.
- **English and Turkish.** It follows the language of Obsidian, or choose one in Kese's settings.
- **Stays in your vault**, in plain text. Kese makes no network requests of its own.

Kese is a notebook for your own numbers. It isn't financial advice, and it doesn't connect to banks. All pictures show invented data.

## Install

Needs Obsidian 1.8.7 or newer.

**With BRAT (easiest, and works on iPhone):** install the BRAT community plugin, choose **Add beta plugin**, enter `kl012007/obsidian-money`, then turn on **Kese** under Settings → Community plugins.

**By hand:** download the files from the [latest release](https://github.com/kl012007/obsidian-money/releases/latest). Copy `main.js`, `manifest.json` and `styles.css` into `<your vault>/.obsidian/plugins/kese/`, restart Obsidian, then turn on **Kese** under Settings → Community plugins.

Open it with the purse on the left, or the command **Open**. The link `obsidian://kese` goes straight to the window to add something, so you can put it on your home screen.

## Accounts and entries

![On a phone](docs/phone.png)

- Amounts can be typed as `1.234,56` or `1,234.56`, and as a sum, such as `120+45`. A single separator with three digits after it counts as thousands, so `1.234` is 1234. The line below the amount shows how it was read.
- A **transfer** moves money between your accounts, and is neither income nor spending. Paying a card is a transfer too, so nothing is counted twice.
- **Correct** on an account's page notes the difference to the real balance. It isn't income or spending either.
- After adding, changing or deleting there is an **Undo** for a few seconds.

## Credit cards

![A credit card](docs/card.png)

Set the limit, the statement day, when payment is due and the minimum in percent. Kese then shows the last statement and what you paid of it, what has come since, what the next one will be, and instalments after that. It reminds you a few days before a payment is due, when you open Obsidian.

If the statement day is 31, it is the last day in shorter months. Purchases on the statement day belong to that statement, unless you turn on that they go to the next. Kese adds no interest or fees by itself, so add those as spending. Your bank's statement is always the one that counts.

## Budget and flow

![The flow](docs/flow.png)

Set budgets and expected income under **Budget**. A budget holds from that month on until you change it. In **Flow**, choose a month, a longer period or your own, and tap anything to see the entries behind it. Categories that are too small to see are put together. If more went out than came in, the missing part has its own band.

An instalment purchase counts in full in the month you bought it. A setting counts it month by month instead.

## Repeating entries, currencies and CSV

- **Repeat**, under **Details** when you add something, is for salary, rent and subscriptions. They are added on their day, the next time you open Obsidian. **More → Repeating** lists them.
- **More → Exchange rates** has what one unit of another currency is worth in your main one. One rate is used for all months, also past ones. Without a rate, that currency is left out of the totals, and Kese says so.
- **More → Import and export** reads a CSV file, and shows what will be added before anything changes. Importing the same file again adds nothing twice. Exports go to `Money/Exports`, also with the command **Export all entries**.
- **More → Settings** has the main currency, how instalments count, when to remind you of card payments, how numbers look, and the folder.

## Sync with a hub

One device is the hub, usually a computer. Phones sync with it when both are on the same Wi-Fi with Obsidian open, and the hub passes on what each one changed, even if the phones are never on at the same time. Everything also works offline, and catches up later.

1. Install [LAN Link](https://github.com/kl012007/obsidian-lan-link) 1.0.0 or newer and Kese 1.1.0 or newer on each device. On both, open **Devices** in Kese and tap **Connect a device**, show the code on one and scan it on the other.
2. On the computer, open **Devices** in Kese and choose **This is the hub**.
3. On the phone, open **More → Devices**, choose **Sync with a hub**, and choose the computer.
4. Both show a number. If it is the same, tap **Approve** on the computer.

If two devices change the same entry, both changes stay if they are to different things, such as the note and the amount. If both changed the same thing while apart, one of the two wins, and it is the same one on all devices. A deletion wins over other changes to that entry.

**Security**

- No device gets any of your data just because LAN Link is connected to it. The phone has to choose the hub, and you have to approve the phone on the hub. Once you have chosen what this device is, Kese only tells connected devices that it is there.
- With LAN Link 1.1.0 or newer, a device that you connect from Kese is only for Kese, and other plugins can't use it. If you connect in LAN Link instead, turn on Kese there, on both devices.
- LAN Link encrypts the connection and proves that a device has the same key as when you paired it. Kese remembers that key's fingerprint, and also which vault it was, so another vault on the same phone has to ask again.
- The name of a device is whatever its owner typed, so go by the number and not the name.
- LAN Link renews a device's key about once a year. Then the device has to be approved again. The same happens if Obsidian's storage on it is cleared.
- **Remove** on the hub stops all syncing with a device. What it already has stays there.
- An approved device sees and can change everything. There is no read-only access.
- Other plugins in your vault can read your files, and could also send messages in Kese's name.
- The files aren't encrypted. Anyone who can open the vault can read them.

## Where the data is

In the folder `Money` in your vault, which you can rename or move. Each device writes only to its own files, one for each month, such as `2026-12 k3x9a2bc.jsonl`. Every line is one change:

```
{"at":"2026-12-05T09:12:44.120Z","id":"tx:8f2k…","s":[412,"k3x9a2bc"],"set":{"sum":{"type":"expense","amount":18550,"currency":"TRY","account":"acc:p0c4…"},"date":"2026-12-05","category":"cat:coffee"}}
```

- `id` is what it is about: `tx` an entry, `acc` an account, `cat` and `grp` a category and its group, `bud` a budget, `rule` a repeating entry, `rate` an exchange rate, `set` the shared settings.
- `set` has the new values. Amounts are whole numbers in the smallest unit, so `18550` is ₺185.50.
- `s` is a counter and the device. For each value, the highest one counts. `at` is only for people who read the file.
- Deleting adds a line with `"del":true`. Lines are never changed or removed, so the old values stay in the files.

As no two devices write to the same file, Obsidian Sync, iCloud, Syncthing or Git can sync the folder as well, and copies that they make after a conflict are read too. In Obsidian Sync, turn on **Sync all other types**.

If a line or a file can't be read, Kese says so, leaves the file alone and writes to a new one. If all files disappear while Obsidian is open, it stops writing and offers to write them again. This doesn't replace a backup.

## Tested so far

In Obsidian 1.16.2 on Linux, with the phone layout that Obsidian can imitate there:

- First start, accounts, a card from purchase to payment, instalments, budgets, the flow chart, import and export, undo, restarting, and moving the folder. Also a damaged file and a deleted folder.
- Syncing between a hub and two phones: three copies of Obsidian on one computer with LAN Link 0.5.0, paired with copied codes. This included changes to the same entry on both phones while the hub was off, a deletion, phones that were never on at the same time, a device that wasn't approved yet, and one that was removed. The approved devices ended up with the same data, and the other two got nothing. That was version 1.0.
- The sync of 1.1, which is part of LAN Link now, between two copies of Obsidian in the same way: choosing and approving, that nothing is sent before that, changes on both while apart, a restart, and updating both from 1.0 without having to approve again. Two phones and removing a device were only tested automatically with it.
- Automatic tests for amounts, statements, instalments, budgets, the files, and syncing with lost, doubled and swapped messages.

**Not tested yet:** a real iPhone or Android phone, macOS and Windows, a real Wi-Fi between separate devices, changing the same field on two devices at once (only in the automatic tests), a hub that is replaced by another, syncing the folder with Obsidian Sync or iCloud, files from real banks, and years of entries.

## Build

```
npm install
npm test
npm run build
```

## Thanks

The typeface is [Onest](https://github.com/simpals/onest), under the SIL Open Font License. The interface uses [Preact](https://preactjs.com). The icons are [Lucide](https://lucide.dev), as they come with Obsidian.

## Important Notice

Please keep in mind this is a personal endeavour filled with some clanker-slop however any issue reported is always welcome

## Release

Bump `version` in `manifest.json` (and add it to `versions.json`), then push to `main`. A workflow builds and publishes the release.

## License

[MIT](LICENSE)
