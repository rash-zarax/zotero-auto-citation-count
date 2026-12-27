<div align="center">

<img src="src/icons/logo.svg" width="112" alt="Auto-citation count logo">

# Auto-citation count for Zotero

**See how often your articles and books are cited, right in your Zotero library.**

[![Zotero 9 and 10](https://img.shields.io/badge/Zotero-9%20%7C%2010-4072e5?style=flat-square&logo=zotero&logoColor=white)](https://www.zotero.org)
[![Latest release](https://img.shields.io/github/v/release/rash-zarax/zotero-auto-citation-count?style=flat-square&color=4072e5)](https://github.com/rash-zarax/zotero-auto-citation-count/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/rash-zarax/zotero-auto-citation-count/total?style=flat-square&color=4072e5)](https://github.com/rash-zarax/zotero-auto-citation-count/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-4072e5?style=flat-square)](LICENSE)

[Install](#install) · [Use](#use) · [Robot checks](#robot-checks) · [Settings](#settings) · [How it works](#how-it-works) · [Privacy](#privacy)

</div>

![Zotero library with a sortable citation count column](docs/images/library.png)

## Features

- **Articles and books**: uses the DOI, ISBN, arXiv ID or PMID, then the title and author.
- **Three sources**: Google Scholar first, then Semantic Scholar and Crossref.
- **Sortable column**: put your most cited items on top.
- **Source included**: every count says where it came from.
- **Robot checks handled**: if Google Scholar asks whether you're a robot, you answer in a window and the search continues.
- **New items**: optionally gets counts as you add items.

The count is saved in the item's **Extra** field:

```text
23 citations (Google Scholar)
1 citation (Crossref)
0 citation (Semantic Scholar)
```

## Install

1. Download `auto-citation-count.xpi` from the [latest release](https://github.com/rash-zarax/zotero-auto-citation-count/releases/latest). In Firefox, right-click the link and choose *Save Link As…*
2. In Zotero, open **Tools → Plugins**.
3. Click the gear icon, choose **Install Plugin From File…** and select the downloaded file.

Zotero installs later versions from this page automatically.

## Use

**Get counts:** select one or more items, right-click and choose **Auto-citation count**. Do the same later to update them.

**Show the column:** right-click any column header in the item list and tick **Auto-citation count**. Click the header to sort.

A window shows the result for each item:

![Progress window with a citation count for each item](docs/images/progress.png)

## Robot checks

Google Scholar often asks for an "I'm not a robot" check, sometimes on the first search. When it does, or shows anything else instead of results:

1. A window opens with the check.
2. Answer it. The window closes and the search carries on.
3. If you'd rather not, close the window. Semantic Scholar and Crossref are used for the remaining items.

The same happens if one of the other sources shows such a check. The plugin never answers a check for you.

Google Scholar has no official way for programs to read citation counts, and some similar plugins leave it out because of Google's terms of service. Work in modest batches, or switch Google Scholar off in the settings if you prefer. After very many searches, Google may block your connection for a while.

## Settings

Open Zotero's settings and choose **Auto-citation count**.

![Settings page](docs/images/settings.png)

| Setting | At first |
| --- | --- |
| Get counts for newly added items automatically | Off |
| Use Google Scholar, Semantic Scholar, Crossref | On |
| Search by title if the DOI or ISBN isn't found | On |
| Show robot checks in a window | On |
| Seconds between Google Scholar searches | 5 |
| Semantic Scholar API key | Empty |

## How it works

1. The sources are asked in order: Google Scholar, Semantic Scholar, Crossref. The first count above zero is used.
2. Within a source, the DOI comes first. If it isn't found or has no citations, the ISBN is tried.
3. If neither is found, the source is searched by title and author.
4. Search results are compared with your item. The title has to match, and for title searches the author as well. The year is compared if there is no author.
5. Zero is saved only if every source you use could be asked and none had more.
6. If a source is unavailable, a count you already have from it is kept.

*Date Modified* isn't changed by a new count, and the rest of the Extra field is left as it is.

## Limitations

- Counts differ between sources, because each covers different publications.
- Semantic Scholar can't be searched by ISBN, and Crossref knows few ISBNs, so most book counts come from a title search or from Google Scholar.
- If Google changes the layout of its results, Google Scholar may stop working until the plugin is updated.

## Privacy

The DOI, ISBN, arXiv ID, PMID, title and first author of an item are sent to the sources you have switched on. Nothing else is sent, and the plugin collects nothing itself. A Semantic Scholar API key is stored unencrypted in your Zotero settings.

## Development

The plugin is plain JavaScript in [`src`](src), without dependencies.

| File | Purpose |
| --- | --- |
| `bootstrap.js` | Menu, column, automatic mode and updating items |
| `sources.js` | Google Scholar, Semantic Scholar, Crossref and robot checks |
| `matcher.js` | Comparing results with an item |
| `extra.js` | Reading and writing the Extra field |

Build the `.xpi` on Windows:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/build.ps1
```

Bug reports and suggestions are welcome in [Issues](https://github.com/rash-zarax/zotero-auto-citation-count/issues).

## License

[MIT](LICENSE). This is an independent project and is not affiliated with Zotero, Google Scholar, Semantic Scholar or Crossref.
