/* exported ExtraField */

// Reads and writes the "23 citations (Google Scholar)" line of the Extra field
var ExtraField = {
  LINE: /^[ \t]*(\d+) citations? \((Google Scholar|Semantic Scholar|Crossref)\)[ \t]*$/i,

  format(count, source) {
    return `${count} ${count > 1 ? "citations" : "citation"} (${source})`;
  },

  /**
   * @return {{count: Number, source: String}|null}
   */
  read(extra) {
    for (let line of extra.split("\n")) {
      let match = line.match(this.LINE);
      if (match) return { count: parseInt(match[1]), source: match[2] };
    }
    return null;
  },

  /**
   * Replaces the existing line where it stands, or adds one at the end. (Zotero stops reading
   * "Field: value" lines at the first line of another kind, so those need to stay above.)
   */
  write(extra, count, source) {
    let written = false;
    let lines = extra.split("\n").flatMap(line => {
      if (!this.LINE.test(line)) return [line];
      if (written) return [];
      written = true;
      return [this.format(count, source)];
    });
    if (written) return lines.join("\n");
    let rest = extra.trimEnd();
    return (rest ? rest + "\n" : "") + this.format(count, source);
  }
};
