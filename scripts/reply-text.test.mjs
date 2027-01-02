import test from "node:test";
import assert from "node:assert/strict";
import { replyText } from "../src/reply-text.ts";

const visible = content => replyText(content).map(span => span.text).join("");

test("Arabic headings and emphasis preserve text order and punctuation", () => {
  assert.deepEqual(replyText("## المجموع *اليوم*"), [
    { text: "المجموع ", heading: true },
    { text: "اليوم", heading: true, emphasis: "italic" },
  ]);
  assert.deepEqual(replyText("**12 JD**، *نقدًا*"), [
    { text: "12 JD", heading: false, emphasis: "bold" },
    { text: "، ", heading: false },
    { text: "نقدًا", heading: false, emphasis: "italic" },
  ]);
});

test("bullets, blank lines and trailing line breaks survive selection", () => {
  assert.equal(visible("# Total\r\n\r\n- **Food**\n* Taxi\n+ Tea\n"), "Total\n\n• Food\n• Taxi\n• Tea\n");
});

test("unmatched markers, arithmetic, HTML and links stay literal", () => {
  for (const line of ["#123", "-42", "2 * 3 * 4", "**open*", "*one\ntwo*", "<b>hello</b>", "[tap](https://example.org)"]) {
    assert.equal(visible(line), line);
  }
});
