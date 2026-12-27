/* exported Matcher */

// Decides whether a search result is the same work as a Zotero item.
// Works and results are { title, authors, year }.
var Matcher = {
  /**
   * @param {Object} work
   * @param {Object[]} results - Each also has a `count`
   * @param {Boolean} checkCreator - Require the author, or else the year, to agree as well
   * @return {Object|null} The matching result with the most citations, since a catalogue
   *     may list the same work more than once
   */
  pick(work, results, checkCreator) {
    let matches = results.filter(result =>
      this.titlesMatch(work.title, result.title) && (!checkCreator || this.creatorsMatch(work, result)));
    return matches.reduce((best, result) => (!best || result.count > best.count ? result : best), null);
  },

  titlesMatch(a, b) {
    let [fullA, fullB] = [this._words(a), this._words(b)];
    if (!fullA || !fullB) return false;
    if (fullA == fullB) return true;

    // Google Scholar shortens long titles
    if (/(…|\.\.\.)\s*$/.test(b)) return fullB.split(" ").length >= 4 && fullA.startsWith(fullB + " ");

    // One side may leave out the subtitle. Two different subtitles are two different works.
    let [mainA, mainB] = [this._words(this._mainTitle(a)), this._words(this._mainTitle(b))];
    return (mainA == fullA && mainB == fullA) || (mainB == fullB && mainA == fullB);
  },

  creatorsMatch(work, result) {
    if (work.authors.length && result.authors) {
      let available = ` ${this._words(result.authors)} `;
      return work.authors.some(name => {
        let words = this._words(name);
        return words && available.includes(` ${words} `);
      });
    }
    return !!work.year && !!result.year && Math.abs(work.year - result.year) <= 1;
  },

  _mainTitle(title) {
    return title.split(/\s*[:;?!(]\s*|\.\s+|\s+[-\u2013\u2014]+\s+|\s*\u2014\s*/).find(part => part.trim()) || title;
  },

  // Lowercase words without accents and punctuation
  _words(text) {
    return (String(text || "")
      .replace(/<[^>]+>/g, "")
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .replace(/['\u2019]/g, "")
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) || []).join(" ");
  }
};
