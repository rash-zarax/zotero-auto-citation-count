/* global Zotero, Services, DOMParser, ExtraField */
/* exported Sources, SourceError, RobotCheck, getPref */

const PREF_BRANCH = "extensions.auto-citation-count.";
const REQUEST_TIMEOUT = 30000;

function getPref(name) {
  return Zotero.Prefs.get(PREF_BRANCH + name, true);
}

// The source gave no usable answer, which says nothing about the number of citations
class SourceError extends Error {
  /**
   * @param {Boolean} [skip] - Don't ask this source again during the current run
   */
  constructor(message, skip = false) {
    super(message);
    this.skip = skip;
  }
}

/**
 * Shows a page that stands between a website and its answer, so that the user can deal with it.
 * That is mostly an "I'm not a robot" check, but it can also be a consent or error page.
 * The answer is kept in cookies that Zotero's own requests use as well.
 */
var RobotCheck = {
  window: null,

  isRobotPage(text) {
    return /^\s*</.test(text)
      && !/class="[^"]*\bgs_ri\b/.test(text)
      && /g-recaptcha|gs_captcha|recaptcha\/|\/sorry\/|h-captcha|cf-turnstile|challenge-platform|awswaf|id="captcha/i.test(text);
  },

  /**
   * @param {Function} isAnswer - Whether the text of a page is what was asked for
   * @return {Promise<String>} Source code of the page behind the check
   */
  async solve(url, sourceName, isAnswer) {
    let win = this.window = Zotero.openInViewer(url);
    try {
      await new Promise(resolve => {
        if (win.document?.readyState == "complete" && win.document.querySelector("browser")) resolve();
        else win.addEventListener("load", resolve, { once: true });
      });
      Zotero.Utilities.Internal.activate(win);
      while (!win.closed) {
        await Zotero.Promise.delay(500);
        let html = await this._getHTML(win);
        if (html && isAnswer(html)) return html;
      }
    }
    finally {
      this.window = null;
      if (!win.closed) win.close();
    }
    throw new SourceError(`${sourceName} skipped because its window was closed`, true);
  },

  cancel() {
    this.window?.close();
  },

  async _getHTML(win) {
    try {
      let global = win.document.querySelector("browser").browsingContext.currentWindowGlobal;
      return await global.getActor("PageData").sendQuery("documentHTML");
    }
    catch {
      // The page is being replaced by the next one
      return null;
    }
  }
};

/**
 * Each source has
 *   name
 *   pref - Name of the setting that switches it on
 *   getQueries(work) - Searches to try in order: { type, value, exact }. The result of an
 *     exact query needs no comparison with the item.
 *   search(query, work) - Returns [{ title, authors, year, count }] or throws a SourceError
 */
var Sources = [
  {
    name: "Google Scholar",
    pref: "googleScholar",
    getDelay: () => Math.max(1, getPref("googleScholarDelay") || 0) * 1000,

    getQueries: work => [
      work.doi && { type: "DOI", value: work.doi },
      ...work.isbns.map(isbn => ({ type: "ISBN", value: isbn })),
      { type: "title" }
    ],

    async search(query, work) {
      let terms = query.type == "title"
        ? [work.title, work.authors[0]].filter(Boolean).join(" ")
        : `"${query.value}"`;
      let url = "https://scholar.google.com/scholar?hl=en&q=" + encodeURIComponent(terms);
      let { text } = await request(this, url, {
        isAnswer: html => this.isAnswer(html),
        // Whatever comes instead of results, the user may be able to get past it
        needsUser: html => !this.isAnswer(html)
      });
      return this.parse(text);
    },

    /**
     * Whether it is a page of results, even if there are none
     */
    isAnswer(html) {
      const CHECK = "#gs_captcha_ccl, #gs_captcha_f, #captcha-form, .g-recaptcha";
      let doc = new DOMParser().parseFromString(html, "text/html");
      return !!doc.querySelector("#gs_res_ccl .gs_ri")
        || (!!doc.querySelector("#gs_res_ccl") && !doc.querySelector(CHECK));
    },

    parse(html) {
      let doc = new DOMParser().parseFromString(html, "text/html");
      return [...doc.querySelectorAll(".gs_r.gs_or")].map(row => {
        let heading = row.querySelector(".gs_rt");
        // Labels such as [BOOK] and [CITATION]
        heading?.querySelectorAll(".gs_ctc, .gs_ctu").forEach(label => label.remove());
        let [authors, publication = ""] = (row.querySelector(".gs_a")?.textContent || "").split(/\s[-\u2013]\s/);
        let cited = row.querySelector('.gs_fl a[href*="cites="]')?.textContent.match(/\d+/);
        return {
          title: heading?.textContent.trim() || "",
          authors,
          year: parseInt(publication.match(/\b(1[5-9]|20)\d\d\b/)?.[0]) || null,
          count: cited ? parseInt(cited[0]) : 0
        };
      });
    }
  },

  {
    name: "Semantic Scholar",
    pref: "semanticScholar",
    getDelay: () => 1100,

    getQueries: work => [
      work.doi && { type: "DOI", value: work.doi, exact: true },
      work.arxiv && { type: "ARXIV", value: work.arxiv, exact: true },
      work.pmid && { type: "PMID", value: work.pmid, exact: true },
      { type: "title" }
    ],

    async search(query, work) {
      let path = query.type == "title"
        ? "search/match?query=" + encodeURIComponent(work.title) + "&"
        : encodeURIComponent(`${query.type}:${query.value}`) + "?";
      let key = getPref("semanticScholarKey").trim();
      let json = await requestJSON(
        this,
        `https://api.semanticscholar.org/graph/v1/paper/${path}fields=title,year,authors,citationCount`,
        key ? { "x-api-key": key } : {}
      );
      if (!json) return [];
      return (query.type == "title" ? json.data || [] : [json]).map(paper => ({
        title: paper.title,
        authors: (paper.authors || []).map(author => author.name).join(", "),
        year: paper.year,
        count: paper.citationCount || 0
      }));
    }
  },

  {
    name: "Crossref",
    pref: "crossref",
    getDelay: () => 200,

    getQueries: work => [
      work.doi && { type: "DOI", value: work.doi, exact: true },
      ...work.isbns.map(isbn => ({ type: "ISBN", value: isbn })),
      { type: "title" }
    ],

    async search(query, work) {
      const FIELDS = "&rows=20&select=title,subtitle,author,editor,issued,is-referenced-by-count";
      let path;
      if (query.type == "DOI") path = "/" + encodeURIComponent(query.value);
      else if (query.type == "ISBN") path = `?filter=isbn:${query.value}${FIELDS}`;
      else {
        path = "?query.bibliographic=" + encodeURIComponent(work.title)
          + (work.authors[0] ? "&query.author=" + encodeURIComponent(work.authors[0]) : "") + FIELDS;
      }
      let json = await requestJSON(this, "https://api.crossref.org/works" + path);
      if (!json) return [];
      return (query.type == "DOI" ? [json.message] : json.message.items || []).map(record => ({
        title: [record.title?.[0], record.subtitle?.[0]].filter(Boolean).join(": "),
        authors: [...(record.author || []), ...(record.editor || [])].map(p => p.family || p.name).join(", "),
        year: record.issued?.["date-parts"]?.[0]?.[0] || null,
        count: record["is-referenced-by-count"] || 0
      }));
    }
  }
];

var lastRequests = new Map();

// An API's answer in a window: Firefox's JSON viewer, or plain text
const isJSONPage = html => html.includes("chrome://devtools-jsonview") || /<pre[^>]*>\s*[{[]/.test(html);

/**
 * @param {Function} [options.isAnswer] - Whether the text of a page shown in a window is the answer
 * @param {Function} [options.needsUser] - Whether to show the user a window instead of accepting the text
 * @return {Promise<{text: String, status: Number}>}
 */
async function request(source, url, {
  headers = {}, isAnswer = isJSONPage, needsUser = text => RobotCheck.isRobotPage(text)
} = {}) {
  const RETRY_DELAYS = [3000, 8000];
  for (let attempt = 0; ; attempt++) {
    let wait = (lastRequests.get(source) || 0) + source.getDelay() - Date.now();
    if (wait > 0) await Zotero.Promise.delay(wait);

    let xhr;
    try {
      xhr = await Zotero.HTTP.request("GET", url, {
        headers, successCodes: false, errorDelayMax: 0, timeout: REQUEST_TIMEOUT
      });
    }
    catch (e) {
      Zotero.debug(`Auto-citation count: ${source.name}: ${e}`);
      throw new SourceError(`${source.name} could not be reached`);
    }
    finally {
      lastRequests.set(source, Date.now());
    }

    let { status, responseText: text } = xhr;
    if (needsUser(text)) {
      if (!getPref("showRobotCheck")) {
        throw new SourceError(`${source.name} asked for a robot check or gave an unexpected answer (${status})`, true);
      }
      let html = await RobotCheck.solve(url, source.name, isAnswer);
      lastRequests.set(source, Date.now());
      if (source.pref == "googleScholar") return { text: html, status: 200 };
      // An API's answer is altered by being shown in a window, so ask for it again
      if (attempt < RETRY_DELAYS.length) continue;
    }
    if ((status == 429 || status >= 500) && source.pref != "googleScholar" && attempt < RETRY_DELAYS.length) {
      await Zotero.Promise.delay(RETRY_DELAYS[attempt]);
      continue;
    }
    return { text, status };
  }
}

/**
 * @return {Promise<Object|null>} null if the source has no such record
 */
async function requestJSON(source, url, headers) {
  let { text, status } = await request(source, url, { headers });
  if (status == 404) return null;
  if (status == 429) throw new SourceError(`${source.name} is busy, try again later`);
  if (status == 401 || status == 403) throw new SourceError(`${source.name} refused the request (${status})`);
  try {
    if (status == 200) return JSON.parse(text);
  }
  catch (e) {
    Zotero.debug(`Auto-citation count: ${source.name}: ${e}`);
  }
  throw new SourceError(`${source.name} gave an unexpected answer (${status})`);
}
