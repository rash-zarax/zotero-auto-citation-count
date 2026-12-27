/* global Zotero, Services, Matcher, ExtraField, Sources, SourceError, RobotCheck, getPref */

const FTL_FILE = "auto-citation-count.ftl";
const PLUGIN_NAME = "Auto-citation count";
const QUEUE_ID = "auto-citation-count";
// The progress window only accepts names of Zotero's own strings
const QUEUE_STRINGS = {
  "auto-citation-count.title": PLUGIN_NAME,
  "auto-citation-count.item": "Item",
  "auto-citation-count.result": "Result"
};
// Let whatever added an item finish with it before looking it up
const AUTO_DELAY = 3000;
const MAX_ISBNS = 2;

var notifierID = null;
var progressQueue = null;
var timers = new Set();
// Jobs are { item, auto }. Automatic ones run without the progress window.
var jobs = [];
var currentJob = null;

function install() {}
function uninstall() {}

async function startup({ id, rootURI }) {
  for (let file of ["matcher.js", "extra.js", "sources.js"]) {
    Services.scriptloader.loadSubScript(rootURI + file, globalThis);
  }
  await Zotero.uiReadyPromise;

  Object.assign(Zotero.Intl.strings, QUEUE_STRINGS);
  progressQueue = Zotero.ProgressQueues.get(QUEUE_ID) || Zotero.ProgressQueues.create({
    id: QUEUE_ID,
    title: "auto-citation-count.title",
    columns: ["auto-citation-count.item", "auto-citation-count.result"]
  });
  progressQueue.addListener("cancel", cancelManualJobs);

  for (let window of Zotero.getMainWindows()) onMainWindowLoad({ window });

  // Zotero removes the settings pane, menu and column itself when the plugin shuts down
  Zotero.PreferencePanes.register({
    pluginID: id,
    src: rootURI + "preferences.xhtml",
    label: PLUGIN_NAME,
    image: rootURI + "icons/logo.svg"
  });
  Zotero.MenuManager.registerMenu({
    menuID: "auto-citation-count-menu",
    pluginID: id,
    target: "main/library/item",
    menus: [{
      menuType: "menuitem",
      l10nID: "auto-citation-count-menu",
      icon: rootURI + "icons/menu.svg",
      darkIcon: rootURI + "icons/menu-dark.svg",
      onShowing: (_event, context) => context.setVisible((context.items || []).some(isEligible)),
      onCommand: (_event, context) => updateManually((context.items || []).filter(isEligible))
    }]
  });
  Zotero.ItemTreeManager.registerColumn({
    dataKey: "auto-citation-count",
    label: PLUGIN_NAME,
    pluginID: id,
    width: "165",
    // Zotero sorts by this text, so pad it to put 100 after 23
    dataProvider: item => {
      let citations = item.isRegularItem() && ExtraField.read(item.getField("extra"));
      return citations ? String(citations.count).padStart(9, "0") : "";
    },
    renderCell: (_index, data, column, _isFirstColumn, doc) => {
      let cell = doc.createElement("span");
      cell.className = `cell ${column.className}`;
      cell.textContent = data && String(parseInt(data));
      return cell;
    },
    zoteroPersist: ["width", "hidden", "sortDirection"]
  });

  notifierID = Zotero.Notifier.registerObserver({ notify: onNotify }, ["item"], QUEUE_ID);
}

function shutdown() {
  if (notifierID) Zotero.Notifier.unregisterObserver(notifierID);
  for (let timer of timers) clearTimeout(timer);
  jobs = [];
  RobotCheck.cancel();
  progressQueue?.removeListener("cancel", cancelManualJobs);
  for (let window of Zotero.getMainWindows()) onMainWindowUnload({ window });
}

function onMainWindowLoad({ window }) {
  window.MozXULElement.insertFTLIfNeeded(FTL_FILE);
}

function onMainWindowUnload({ window }) {
  window.document.querySelector(`link[href="${FTL_FILE}"]`)?.remove();
}

function isEligible(item) {
  return item.isRegularItem()
    && !item.isFeedItem
    && !item.deleted
    && Zotero.Libraries.get(item.libraryID).editable;
}

function updateManually(items) {
  for (let item of items) {
    if (currentJob?.item == item) continue;
    // A manual request replaces a waiting automatic one, so that its result is shown
    jobs = jobs.filter(job => job.item != item);
    jobs.push({ item, auto: false });
    progressQueue.addRow(item);
  }
  progressQueue.getDialog().open();
  runJobs();
}

function cancelManualJobs() {
  jobs = jobs.filter(job => job.auto);
  if (currentJob && !currentJob.auto) RobotCheck.cancel();
}

function onNotify(event, _type, ids) {
  if (event != "add" || !getPref("autoNewItems")) return;
  // Items downloaded by sync are marked as synced. They get their count from the computer
  // they were added on.
  let added = Zotero.Items.get(ids).filter(item => item && !item.synced && isEligible(item));
  if (!added.length) return;

  let timer = setTimeout(() => {
    timers.delete(timer);
    for (let item of added) {
      if (currentJob?.item == item || jobs.some(job => job.item == item)) continue;
      // It may have come with a count, for example as a copy of another item
      if (ExtraField.read(item.getField("extra"))) continue;
      jobs.push({ item, auto: true });
    }
    runJobs();
  }, AUTO_DELAY);
  timers.add(timer);
}

async function runJobs() {
  if (currentJob) return;
  // Sources that refused to answer aren't asked again for the remaining items
  let skipped = new Map();
  while ((currentJob = jobs.shift())) {
    let { item, auto } = currentJob;
    let update = (status, message) => {
      if (!auto) progressQueue.updateRow(item.id, status, message);
    };
    update(Zotero.ProgressQueue.ROW_PROCESSING, Zotero.getString("general.processing"));
    try {
      let result = await updateItem(item, skipped);
      update(Zotero.ProgressQueue.ROW_SUCCEEDED, result);
    }
    catch (e) {
      Zotero.debug(`${PLUGIN_NAME}: ${item.libraryKey}: ${e}`);
      if (!(e instanceof NoCountError)) Zotero.logError(e);
      update(Zotero.ProgressQueue.ROW_FAILED, e.message || String(e));
    }
  }
}

// An expected outcome that is reported to the user but isn't a malfunction
class NoCountError extends Error {}

/**
 * @param {Map<Object, String>} skipped - Sources not to ask, with the reason. May be added to.
 * @return {Promise<String>} Description of the result
 */
async function updateItem(item, skipped) {
  if (!Zotero.Items.exists(item.id) || !isEligible(item)) throw new NoCountError("This item is no longer available");
  let work = getWork(item);
  if (!work.title && !work.doi && !work.arxiv && !work.pmid) {
    throw new NoCountError("This item has no title, DOI or other identifier");
  }

  let sources = Sources.filter(source => getPref(source.pref));
  if (!sources.length) throw new NoCountError("All sources are switched off in the settings");
  let { found, failures } = await findCount(work, sources, skipped);
  let reasons = [...failures.values()].join("; ");

  if (!found) throw new NoCountError(reasons ? `Not found. ${reasons}` : "Not found in any source");
  // Another source may well know citations that the ones that did answer don't
  if (!found.count && failures.size) throw new NoCountError(`0 found, but not saved: ${reasons}`);
  let existing = ExtraField.read(item.getField("extra"));
  let failedSource = existing && [...failures.keys()].find(source => source.name == existing.source);
  if (failedSource) {
    throw new NoCountError(`Kept ${ExtraField.format(existing.count, existing.source)}: ${failures.get(failedSource)}`);
  }

  if (!Zotero.Items.exists(item.id)) throw new NoCountError("This item is no longer available");
  let extra = ExtraField.write(item.getField("extra"), found.count, found.source.name);
  if (extra != item.getField("extra")) {
    item.setField("extra", extra);
    // A new count isn't an edit by the user, so leave "Date Modified" alone
    await item.saveTx({ skipDateModifiedUpdate: true });
  }
  return ExtraField.format(found.count, found.source.name) + (reasons ? ` – ${reasons}` : "");
}

/**
 * Asks the sources in order until one has a count above zero.
 *
 * @return {Promise<{found: {count, source}|null, failures: Map<Object, String>}>}
 */
async function findCount(work, sources, skipped) {
  let zero = null;
  let failures = new Map();
  for (let source of sources) {
    if (skipped.has(source)) {
      failures.set(source, skipped.get(source));
      continue;
    }
    try {
      let count = await findCountInSource(work, source);
      if (count) return { found: { count, source }, failures };
      if (count === 0) zero ||= { count, source };
    }
    catch (e) {
      if (!(e instanceof SourceError)) throw e;
      failures.set(source, e.message);
      if (e.skip) skipped.set(source, e.message);
    }
  }
  return { found: zero, failures };
}

/**
 * @return {Promise<Number|null>} null if the source doesn't have the work
 */
async function findCountInSource(work, source) {
  let count = null;
  for (let query of source.getQueries(work)) {
    if (!query) continue;
    if (query.type == "title" && (count !== null || !work.title || !getPref("titleSearch"))) continue;
    let results = await source.search(query, work);
    let match = query.exact ? results[0] : Matcher.pick(work, results, query.type == "title");
    Zotero.debug(`${PLUGIN_NAME}: ${source.name}, ${query.type} ${query.value || work.title}: `
      + `${results.length} results, ${match ? match.count + " citations" : "no match"}`);
    if (match) count = match.count;
    // A record without citations can have a twin under the ISBN that has them
    if (count) break;
  }
  return count;
}

function getWork(item) {
  let field = name => String(item.getField(name, false, true) || "");
  let extra = field("extra");
  let fromExtra = name => extra.match(new RegExp(`^\\s*${name}\\s*:\\s*(.+)$`, "im"))?.[1] || "";

  let doi = Zotero.Utilities.cleanDOI(field("DOI") || fromExtra("DOI")) || null;
  let isbnText = field("ISBN") || fromExtra("ISBN");
  let isbns = [isbnText, ...isbnText.split(/[\s,;]+/)].map(isbn => Zotero.Utilities.cleanISBN(isbn)).filter(Boolean);
  let arxiv = [doi || "", field("archiveID"), fromExtra("arXiv"), field("url")].map(text =>
    text.match(/(?:^|arxiv[.:]\s*|arxiv\.org\/(?:abs|pdf)\/)(\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})/i)?.[1]);
  let date = item.getField("date", true, true);

  return {
    title: Zotero.Utilities.unescapeHTML(field("title")).trim(),
    authors: item.getCreators().map(creator => creator.lastName).filter(Boolean),
    year: parseInt(date?.slice(0, 4)) || null,
    doi,
    isbns: [...new Set(isbns)].slice(0, MAX_ISBNS),
    arxiv: arxiv.find(Boolean) || null,
    pmid: (fromExtra("PMID") || field("PMID")).match(/^\d+/)?.[0] || null
  };
}
