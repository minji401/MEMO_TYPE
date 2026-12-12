import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "path";
import { fileURLToPath } from "url";
import {
  parseVisitorBadgeSvg,
  resolveRecordDate,
  shouldSkipRecord,
  applyVisitorSnapshot
} from "../scripts/record-visitors.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");

function extractFunction(src, name) {
  const needle = "function " + name + "(";
  const start = src.indexOf(needle);
  if (start < 0) throw new Error("missing function " + name);
  let depth = 0;
  let begun = false;
  let inStr = null;
  let escape = false;
  for (let i = start; i < src.length; i += 1) {
    const ch = src[i];
    if (inStr) {
      if (escape) {
        escape = false;
        continue;
      }
      if (ch === "\\") {
        escape = true;
        continue;
      }
      if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      inStr = ch;
      continue;
    }
    if (ch === "{") {
      depth += 1;
      begun = true;
    } else if (ch === "}") {
      depth -= 1;
      if (begun && depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error("unclosed function " + name);
}

function loadLogic() {
  const KEYWORDS = {
    c: new Set(["int", "void", "char", "if", "for", "while", "return", "typedef", "struct", "static"]),
    python: new Set(["def", "class", "return", "if", "for", "while"])
  };
  const bundle = [
    extractFunction(html, "isBuiltInId"),
    extractFunction(html, "isBuiltInSnippet"),
    extractFunction(html, "isTypedefLine"),
    extractFunction(html, "isDeclLine"),
    extractFunction(html, "identsIn"),
    extractFunction(html, "isSpotProtectedLine"),
    extractFunction(html, "spotLineExistsElsewhere"),
    extractFunction(html, "findFunctionRanges"),
    extractFunction(html, "mutateReturnLine"),
    extractFunction(html, "mutateIncludeLine"),
    extractFunction(html, "mutatePointerLine"),
    extractFunction(html, "isPlausibleSpotType"),
    extractFunction(html, "collectSpotTypes"),
    extractFunction(html, "mutateTypeLine"),
    extractFunction(html, "mutateAddSemi"),
    extractFunction(html, "mutateSignLine"),
    extractFunction(html, "isCopyableSpotLine"),
    extractFunction(html, "spotErrorNote"),
    extractFunction(html, "enforceSpotBodyHints"),
    extractFunction(html, "mutateForSpot"),
    extractFunction(html, "gradeKeywordSet"),
    extractFunction(html, "tokenizeForGrade"),
    extractFunction(html, "stripOptionalControlBraces"),
    extractFunction(html, "compareCodesFlexible")
  ].join("\n");
  // Modules are strict; compile extracted helpers the same way so reserved
  // identifiers like `protected` fail here instead of only in the browser.
  const factory = new Function(
    "KEYWORDS",
    '"use strict";\n' + bundle + "; return { isBuiltInId, isBuiltInSnippet, isTypedefLine, isDeclLine, identsIn, isSpotProtectedLine, spotLineExistsElsewhere, findFunctionRanges, mutateReturnLine, mutateIncludeLine, mutatePointerLine, isPlausibleSpotType, collectSpotTypes, mutateTypeLine, mutateAddSemi, mutateSignLine, isCopyableSpotLine, spotErrorNote, enforceSpotBodyHints, mutateForSpot, gradeKeywordSet, tokenizeForGrade, stripOptionalControlBraces, compareCodesFlexible };"
  );
  return factory(KEYWORDS);
}

function loadReplay(source) {
  const state = { source, flags: [] };
  const replay = new Function(
    "state",
    '"use strict";\n' + extractFunction(html, "replayTyped") + "\nreturn replayTyped;"
  )(state);
  return { state, replay };
}

function loadTypedBufferBuilder(source) {
  const state = { source };
  const rebuild = new Function(
    "state",
    '"use strict";\n' +
      extractFunction(html, "wasAutoIndent") +
      "\n" +
      extractFunction(html, "rebuildTypedBuffer") +
      "\nreturn rebuildTypedBuffer;"
  )(state);
  return rebuild;
}

const logic = loadLogic();

test("spot logic helpers compile under strict mode", () => {
  assert.equal(typeof logic.mutateSignLine, "function");
  assert.equal(logic.mutateSignLine("    i++;"), "    i--;");
  assert.doesNotMatch(extractFunction(html, "mutateSignLine"), /\b(?:const|let|var)\s+protected\b/);
});

test("typing replay keeps indent flags local and clears deleted errors", () => {
  const source = "  one\n    two";
  const { state, replay } = loadReplay(source);
  const wrong = replay("one\ntwX");
  assert.equal(wrong.flags.includes(2), true);

  state.flags = wrong.flags;
  const previousFlags = state.flags.slice();
  const corrected = replay("one\nt");

  assert.deepEqual(state.flags, previousFlags);
  assert.equal(corrected.flags.includes(2), false);
  assert.deepEqual(corrected.flags.slice(0, 2), [1, 1]);
  assert.deepEqual(corrected.flags.slice(6, 10), [1, 1, 1, 1]);
});

test("tab skips rebuild typed input without auto-indentation", () => {
  const source = "if (flag) {\n    return value;\n    done();";
  const rebuild = loadTypedBufferBuilder(source);
  const resumeIndex = source.indexOf("done");
  const typed = rebuild(resumeIndex);
  const { replay } = loadReplay(source);
  const resumed = replay(typed + "done");

  assert.equal(typed, "if (flag) {\nreturn value;\n");
  assert.equal(resumed.flags.includes(2), false);
  assert.equal(resumed.index, resumeIndex + "done".length);
});

test("HTML has game launch, pick, range, countdown, give-up", () => {
  assert.match(html, /id="gameLaunchBtn"/);
  assert.match(html, />게임</);
  assert.match(html, /data-game="recite"/);
  assert.match(html, /data-game="spot"/);
  assert.doesNotMatch(html, /data-game="mypage"/);
  assert.match(html, /id="mypageOpenBtn"/);
  assert.match(html, /id="mypageView"/);
  assert.match(html, /id="mypageBackBtn"/);
  assert.match(html, /id="finishPracticeBtn"/);
  assert.match(html, /id="finishEditBtn"/);
  assert.match(html, /id="finishReviewBtn"/);
  assert.match(html, /정답 보기/);
  assert.match(html, /타자 연습으로/);
  assert.match(html, /id="spotReviewBar"/);
  assert.match(extractFunction(html, "setFinishActions"), /practiceBtn\.hidden = true/);
  assert.match(extractFunction(html, "setFinishActions"), /editBtn\.hidden = false/);
  assert.match(extractFunction(html, "setFinishActions"), /reviewBtn\.hidden = false/);
  assert.match(extractFunction(html, "enterSpotReview"), /spot-reviewing/);
  assert.match(extractFunction(html, "renderSpotBoard"), /missed-answer/);
  assert.match(extractFunction(html, "renderSpotBoard"), /wrong-pick/);
  assert.match(extractFunction(html, "handleSpotClick"), /wrongClicks/);
  assert.match(html, /랜덤 백지 테스트/);
  assert.doesNotMatch(html, /랜덤 백지 연습/);
  assert.match(html, /id="countdown"/);
  assert.match(html, /id="gameGiveUpBtn"/);
  assert.match(html, /id="gameTimer"/);
  assert.match(html, /id="gameTitleHud"/);
  assert.match(html, /id="gameLeft"/);
  assert.match(extractFunction(html, "beginGamePlay"), /if \(document\.body\.classList\.contains\("view-mypage"\)\) closeMyPage\(\)/);
  assert.match(html, /mypage-tabs/);
  assert.doesNotMatch(html, /id="mypageOverlay"/);
});

test("mypage tracks per-key and finger stats for English/symbols", () => {
  assert.match(html, /KEY_STATS_KEY/);
  assert.match(html, /function isTrackableKey/);
  assert.match(html, /function fingerForChar/);
  assert.match(html, /function recordKeyStat/);
  assert.match(html, /function fingerSpeedEntries/);
  assert.match(extractFunction(html, "isTrackableKey"), /[0-9]/);
  assert.match(extractFunction(html, "isTrackableKey"), /가-힣/);
  assert.match(extractFunction(html, "myPagePanelHtml"), /keyHits/);
  assert.match(extractFunction(html, "myPagePanelHtml"), /keyAcc/);
  assert.match(extractFunction(html, "myPagePanelHtml"), /keySpeed/);
  assert.match(extractFunction(html, "myPagePanelHtml"), /finger/);
  assert.match(extractFunction(html, "myPagePanelHtml"), /renderKeyStatGrid/);
  assert.match(extractFunction(html, "myPagePanelHtml"), /renderMyPageChart\(fingerSpeedEntries[\s\S]*fill:\s*true/);
  assert.match(extractFunction(html, "renderMyPage"), /글쇠별타수/);
  assert.match(extractFunction(html, "renderMyPage"), /글쇠별정확도/);
  assert.match(extractFunction(html, "renderMyPage"), /글쇠별속도/);
  assert.match(extractFunction(html, "renderMyPage"), /손가락빠르기/);
  assert.match(extractFunction(html, "syncCatcherValue"), /recordKeyStat/);
  assert.match(html, /loadKeyStats\(\)/);
});

test("practice speed keeps 40 and code trends use daily line charts", () => {
  assert.match(html, /PRACTICE_KEEP\s*=\s*40/);
  assert.match(html, /CODE_TRENDS_KEY/);
  assert.match(extractFunction(html, "prunePracticeRecords"), /PRACTICE_KEEP/);
  assert.match(extractFunction(html, "prunePracticeRecords"), /persistRecords\(\)/);
  assert.doesNotMatch(extractFunction(html, "prunePracticeRecords"), /deleteDoc/);
  assert.match(extractFunction(html, "saveRecord"), /recordPracticeTrend/);
  assert.match(extractFunction(html, "saveRecord"), /prunePracticeRecords/);
  assert.match(extractFunction(html, "renderTrendLineChart"), /line-path/);
  assert.match(extractFunction(html, "renderTrendLineChart"), /line-dot/);
  assert.match(extractFunction(html, "trendAxisTicks"), /년/);
  assert.match(extractFunction(html, "myPagePanelHtml"), /renderTrendLineChart/);
  assert.match(extractFunction(html, "renderMyPage"), /bindTrendLineHovers/);
});

test("cloud sync keeps my codes and meta stats across devices", () => {
  assert.match(extractFunction(html, "applyCloudList"), /mergeSnippetLists/);
  assert.match(extractFunction(html, "applyCloudList"), /markSnippetDeleted|isSnippetMarkedDeleted/);
  assert.doesNotMatch(html, /function uploadLocalOnlySnippets/);
  assert.match(extractFunction(html, "deleteCurrentSnippet"), /markSnippetDeleted/);
  assert.match(extractFunction(html, "deleteCurrentSnippet"), /persistSnippets/);
  assert.match(extractFunction(html, "subscribeCloudSnippets"), /unsubscribeCloudSnippets/);
  assert.match(extractFunction(html, "onUserSignedIn"), /subscribeCloudMeta/);
  assert.match(extractFunction(html, "persistKeyStats"), /writeKeyStatsCloud|keyStatsCloudTimer/);
  assert.match(extractFunction(html, "keyStatEntries"), /localeCompare/);
  assert.match(extractFunction(html, "renderTrendLineChart"), /origin:\s*true/);
  assert.match(extractFunction(html, "renderTrendLineChart"), /preserveAspectRatio="none"/);
  assert.match(extractFunction(html, "renderTrendLineChart"), /padL\s*=\s*0/);
  assert.match(html, /mypage-chart-wrap\.fill[\s\S]*flex:\s*1\s+1\s+0\s*!important/);
});

test("snippet select opens as an 8-row scroll list", () => {
  assert.match(html, /snippet-select-shell/);
  assert.match(html, /\.snippet-dd-panel/);
  assert.match(html, /\.snippet-dd-group/);
  assert.match(html, /\.snippet-dd-item:hover/);
  assert.match(extractFunction(html, "bindSnippetSelectLimit"), /snippet-dd-trigger/);
  assert.match(extractFunction(html, "refreshSnippetDropdown"), /snippet-dd-group/);
  assert.match(html, /max-height:\s*calc\(32px \* 8\)/);
  assert.match(html, /bindSnippetSelectLimit\(el\.snippetSelect\)/);
  assert.match(html, /bindSnippetSelectLimit\(el\.modalSnippetSelect\)/);
});

test("practice start warns when snippet is unsaved", () => {
  assert.match(extractFunction(html, "hasUnsavedSnippetChanges"), /creatingSnippet/);
  assert.match(extractFunction(html, "startFromModal"), /hasUnsavedSnippetChanges/);
  assert.match(extractFunction(html, "startFromModal"), /window\.confirm/);
  assert.match(extractFunction(html, "startFromModal"), /저장되지 않은 코드/);
});

test("range list checks user snippets and leaves presets unchecked", () => {
  const fn = extractFunction(html, "renderGameRangeList");
  assert.match(fn, /내 코드/);
  assert.match(fn, /기본 코드/);
  assert.match(fn, /range-select-all/);
  assert.match(fn, /packs\.mine[\s\S]*checkbox" checked/);
  assert.match(fn, /packs\.presets[\s\S]*checkbox" data-id=/);
  assert.doesNotMatch(fn.split("packs.presets")[1], /checkbox" checked/);
});

test("records persist locally even when logged in", () => {
  assert.match(extractFunction(html, "saveRecord"), /prunePracticeRecords\(\)/);
  assert.match(extractFunction(html, "prunePracticeRecords"), /persistRecords\(\)/);
  assert.match(extractFunction(html, "persistRecords"), /localStorage\.setItem\(RECORDS_KEY/);
  assert.doesNotMatch(extractFunction(html, "persistRecords"), /if \(state\.user\) return/);
  assert.match(html, /result-clear/);
  assert.match(html, /result-out/);
});

test("countdown uses 3-2-1 then a 1s title hold before unlock", () => {
  const fn = extractFunction(html, "startCountdown");
  assert.match(fn, /\["3", "2", "1"\]/);
  assert.match(fn, /cap.classList.add\("show"\);[\s\S]*?\}, 1000\)\)/);
  assert.match(fn, /setInputLocked\(true\)/);
  assert.match(fn, /setInputLocked\(false\)/);
  assert.match(fn, /spot-countdown/);
  assert.match(html, /body\.spot-game\.spot-countdown \.code-scroll/);
  assert.match(html, /\.countdown \{[\s\S]*?background:\s*var\(--bg-elev\)/);
  assert.match(extractFunction(html, "beginGamePlay"), /el\.board\.innerHTML = ""/);
  assert.match(extractFunction(html, "beginGamePlay"), /renderSpotBoard\(\);[\s\S]*startedAt/);
});

test("typing is locked until countdown finishes", () => {
  assert.match(html, /if \(state\.inputLocked\)/);
  assert.match(extractFunction(html, "injectPracticeKey"), /state\.inputLocked/);
  assert.match(extractFunction(html, "focusPracticeInput"), /state\.inputLocked/);
  assert.match(extractFunction(html, "syncCatcherValue"), /state\.inputLocked/);
});

test("recite game uses free editor submit and large result modal", () => {
  assert.match(html, /id="reciteEditor"/);
  assert.match(html, /\.recite-editor\s*\{[^}]*font-variant-ligatures:\s*none;[^}]*font-feature-settings:\s*"liga"\s+0,\s*"calt"\s+0;/s);
  assert.match(html, /id="reciteSubmitBtn"/);
  assert.match(html, /id="reciteResultOverlay"/);
  assert.match(html, /recite-result-modal/);
  assert.match(html, /\.recite-feedback-code\s*\{[^}]*font-variant-ligatures:\s*none;[^}]*font-feature-settings:\s*"liga"\s+0,\s*"calt"\s+0;/s);
  assert.match(html, /80vh/);
  assert.match(html, /body\.recite-game\s+\.code-scroll/);
  assert.match(extractFunction(html, "submitReciteGame"), /compareCodesFlexible/);
  assert.match(extractFunction(html, "showReciteResult"), /buildReciteFeedbackHtml/);
  assert.match(extractFunction(html, "handleReciteEditorKeydown"), /Enter/);
  assert.match(extractFunction(html, "handleReciteEditorKeydown"), /insertReciteText/);
  assert.match(extractFunction(html, "handleReciteEditorKeydown"), /reciteOutdent|reciteShouldIncreaseIndent/);
  assert.match(extractFunction(html, "insertReciteText"), /keepReciteCaretVisible\(editor\)/);
  assert.match(extractFunction(html, "renderReciteEditor"), /paddingBottom/);
  assert.match(extractFunction(html, "renderReciteEditor"), /keepReciteCaretVisible\(editor\)/);
  assert.match(extractFunction(html, "holdPracticeFocus"), /recite/);
  assert.doesNotMatch(extractFunction(html, "handleBlindLineKey"), /penaltyMs/);
});

test("recite editor scrolls to the caret as it moves down", () => {
  const keepCaretVisible = new Function(
    "window",
    '"use strict";\n' + extractFunction(html, "keepReciteCaretVisible") + "\nreturn keepReciteCaretVisible;"
  )({
    getComputedStyle: () => ({ lineHeight: "20px", paddingTop: "10px", paddingBottom: "10px" })
  });
  const editor = {
    value: "a\nb\nc\nd\ne",
    selectionStart: 9,
    scrollTop: 0,
    clientHeight: 80
  };

  keepCaretVisible(editor);
  assert.equal(editor.scrollTop, 40);
});

test("recite indentation follows block headers across supported languages", () => {
  const shouldIncreaseIndent = new Function(
    '"use strict";\n' + extractFunction(html, "reciteShouldIncreaseIndent") + "\nreturn reciteShouldIncreaseIndent;"
  )();
  [
    ["if (item != NULL)", "c", true],
    ["while (node->next != nullptr)", "cpp", true],
    ["if (item != null)", "java", true],
    ["if (item != root.data):", "python", true],
    ["for item in items:", "python", true],
    ["int value = 2;", "c", false],
    ['value = {"item": 2}', "python", false]
  ].forEach(([line, lang, expected]) => {
    assert.equal(shouldIncreaseIndent(line, lang), expected, line + " (" + lang + ")");
  });
});

test("recite dedents after the single unbraced C-family control statement", () => {
  const nextIndent = new Function(
    '"use strict";\n' +
      extractFunction(html, "reciteIndentUnit") + "\n" +
      extractFunction(html, "reciteShouldIncreaseIndent") + "\n" +
      extractFunction(html, "reciteNextIndentAfterStatement") +
      "\nreturn reciteNextIndentAfterStatement;"
  )();
  function indentAfter(value, lang) {
    const lineStart = value.lastIndexOf("\n") + 1;
    const before = value.slice(lineStart);
    const match = before.match(/^[ \t]*/);
    return nextIndent(value, lineStart, before, match ? match[0] : "", lang);
  }

  assert.equal(indentAfter("if (ready)\n    return NULL;", "c"), "");
  assert.equal(indentAfter("if (outer)\n    if (inner)\n        return NULL;", "c"), "");
  assert.equal(indentAfter("if (ready) {\n    return NULL;", "c"), "    ");
  assert.equal(indentAfter("if ready:\n    return None;", "python"), "    ");
  const handlerStart = html.indexOf("function handleReciteEditorKeydown(");
  const handlerEnd = html.indexOf("function renderReciteEditor(", handlerStart);
  assert.match(html.slice(handlerStart, handlerEnd), /reciteNextIndentAfterStatement/);
});

test("flexible grader allows renamed idents and brace layout differences", () => {
  const expected = [
    "int add(int a, int b)",
    "{",
    "    return a + b;",
    "}"
  ].join("\n");
  const renamed = [
    "int add(int x, int y) {",
    "    return x + y;",
    "}"
  ].join("\n");
  const ok = logic.compareCodesFlexible(expected, renamed, "c");
  assert.equal(ok.ok, true);
  assert.equal(ok.wrongCount, 0);

  const wrong = [
    "int add(int x, int y) {",
    "    return x - y;",
    "}"
  ].join("\n");
  const bad = logic.compareCodesFlexible(expected, wrong, "c");
  assert.equal(bad.ok, false);
  assert.ok(bad.wrongCount >= 1);

  const withBrace = "if (x) { break; }";
  const noBrace = "if (x) break;";
  const braceOk = logic.compareCodesFlexible(withBrace, noBrace, "c");
  assert.equal(braceOk.ok, true);
  assert.equal(braceOk.wrongCount, 0);
});

test("recite grading preserves arrow and not-equal operators", () => {
  const expected = [
    "if (item != root->data) {",
    "    return root->left;",
    "}"
  ].join("\n");
  const typed = [
    "if (value != node->data) {",
    "    return node->left;",
    "}"
  ].join("\n");

  const result = logic.compareCodesFlexible(expected, typed, "c");
  assert.equal(result.ok, true);
  assert.deepEqual(result.wrongLines, []);
});

test("recite grading handles optional nested control braces", () => {
  const expected = [
    "while (front < rear) {",
    "    TreeNode* cur = queue[front++];",
    "    if (cur->left != NULL) {",
    "        queue[rear++] = cur->left;",
    "    }",
    "    if (cur->right != NULL) {",
    "        queue[rear++] = cur->right;",
    "    }",
    "}"
  ].join("\n");
  const typed = [
    "while (front < rear) {",
    "    TreeNode* cur = queue[front++];",
    "    if (cur->left != NULL) queue[rear++] = cur->left;",
    "    if (cur->right != NULL) queue[rear++] = cur->right;",
    "}"
  ].join("\n");

  const result = logic.compareCodesFlexible(expected, typed, "c");
  assert.equal(result.ok, true);
  assert.deepEqual(result.wrongLines, []);
});

test("flexible grader does not cascade after a missing token", () => {
  const expected = [
    "int main() {",
    "    int value = 1;",
    "    return value;",
    "}"
  ].join("\n");
  const typed = [
    "int main() {",
    "    int value = 1",
    "    return value;",
    "}"
  ].join("\n");

  const result = logic.compareCodesFlexible(expected, typed, "c");
  assert.equal(result.ok, false);
  assert.deepEqual(result.wrongLines, [2]);
  assert.match(result.byLine[2].join(" "), /빠진 토큰 ';'/);
});

test("flexible grader summarizes inline replacements concisely as A -> B", () => {
  const expected = [
    "TreeNode* Make(Element item) {",
    "    return Create(item);",
    "}"
  ].join("\n");
  const typedNull = [
    "TreeNode* Make(Element item) {",
    "    return NULL;",
    "}"
  ].join("\n");
  const r1 = logic.compareCodesFlexible(expected, typedNull, "c");
  assert.equal(r1.ok, false);
  assert.deepEqual(r1.wrongLines, [2]);
  assert.deepEqual(r1.byLine[2], ["NULL -> Create(item)"]);

  const typedBare = [
    "TreeNode* Make(Element item) {",
    "    return item;",
    "}"
  ].join("\n");
  const r2 = logic.compareCodesFlexible(expected, typedBare, "c");
  assert.equal(r2.ok, false);
  assert.deepEqual(r2.wrongLines, [2]);
  assert.deepEqual(r2.byLine[2], ["item -> Create(item)"]);
});

test("flexible grader treats comma-separated and separate variable declarations as equivalent", () => {
  const combined = [
    "void init() {",
    "    int front = 0, rear = 0;",
    "    TreeNode *left = NULL, *right = NULL;",
    "}"
  ].join("\n");
  const separated = [
    "void init() {",
    "    int front = 0;",
    "    int rear = 0;",
    "    TreeNode* left = NULL;",
    "    TreeNode* right = NULL;",
    "}"
  ].join("\n");

  const r1 = logic.compareCodesFlexible(combined, separated, "c");
  assert.equal(r1.ok, true);
  assert.equal(r1.wrongCount, 0);

  const r2 = logic.compareCodesFlexible(separated, combined, "c");
  assert.equal(r2.ok, true);
  assert.equal(r2.wrongCount, 0);

  const wrongVal = [
    "void init() {",
    "    int front = 0;",
    "    int rear = 1;",
    "    TreeNode* left = NULL;",
    "    TreeNode* right = NULL;",
    "}"
  ].join("\n");
  const r3 = logic.compareCodesFlexible(combined, wrongVal, "c");
  assert.equal(r3.ok, false);
  assert.deepEqual(r3.wrongLines, [3]);
  assert.deepEqual(r3.byLine[3], ["1 -> 0"]);
});

test("flexible grader reports omitted functions as a red missing block instead of token soup", () => {
  const expected = [
    "bool IsEmpty(TreeNode *bt)",
    "{",
    "    if (bt == NULL)",
    "        return true;",
    "    else",
    "        return false;",
    "}",
    "",
    "Element GetData(TreeNode *bt)",
    "{",
    "    if (IsEmpty(bt))",
    "        return -1;",
    "    return bt->data;",
    "}",
    "",
    "TreeNode* LeftTree(TreeNode *bt)",
    "{",
    "    return bt->left;",
    "}"
  ].join("\n");
  const typed = [
    "bool IsEmpty(TreeNode *bt)",
    "{",
    "    if (bt == NULL)",
    "        return true;",
    "    else",
    "        return false;",
    "}",
    "TreeNode* LeftTree(TreeNode *bt)",
    "{",
    "    return bt->left;",
    "}"
  ].join("\n");

  const result = logic.compareCodesFlexible(expected, typed, "c");
  assert.equal(result.ok, false);
  assert.deepEqual(result.wrongLines, []);
  assert.equal(result.missingBlocks.length, 1);
  assert.equal(result.missingBlocks[0].afterLine, 7);
  assert.equal(result.missingBlocks[0].label, "누락된 함수: GetData");
  assert.equal(result.missingBlocks[0].lines[0], "Element GetData(TreeNode *bt)");
  assert.equal(result.missingBlocks[0].lines[result.missingBlocks[0].lines.length - 1], "}");
  assert.equal(result.wrongCount, result.missingBlocks[0].lines.length);

  const buildFeedback = new Function(
    "esc",
    '"use strict";\n' + extractFunction(html, "buildReciteFeedbackHtml") + "\nreturn buildReciteFeedbackHtml;"
  )((s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"));
  const rendered = buildFeedback(typed, result);
  assert.match(rendered, /recite-missing-block/);
  assert.match(rendered, /누락된 함수: GetData/);
  assert.match(rendered, /Element GetData\(TreeNode \*bt\)/);
  assert.doesNotMatch(rendered, /recite-feedback-line bad/);
});

test("give up exits without saveRecord", () => {
  const fn = extractFunction(html, "giveUpGame");
  assert.match(fn, /exitGame\(\)/);
  assert.doesNotMatch(fn, /saveRecord/);
});

test("user snippet named test is not built-in", () => {
  assert.equal(logic.isBuiltInSnippet({ id: "snippet_1", title: "test", code: "int x;" }), false);
  assert.equal(logic.isBuiltInSnippet({ id: "preset:c:0", title: "배열 스택" }), true);
  assert.equal(logic.isBuiltInSnippet({ id: "preset:c:0", title: "test" }), true);
  assert.equal(logic.isBuiltInSnippet(null), false);
});

test("typedef and declaration lines are protected", () => {
  assert.equal(logic.isTypedefLine("typedef int Element;"), true);
  assert.equal(logic.isDeclLine("typedef int Element;", "c"), true);
  assert.equal(logic.isDeclLine("    int top;", "c"), true);
  assert.equal(logic.isDeclLine("Element *stack;", "c"), true);
  assert.equal(logic.isDeclLine("void push(Stack *s) {", "c"), false);
  assert.equal(logic.isDeclLine("    push(item);", "c"), false);
  assert.equal(logic.isDeclLine("apple = banana;", "python"), true);
});

test("include pointer type and semi mutators work", () => {
  assert.equal(logic.mutateIncludeLine("#include <stdio.h>"), "#include <stdbool.h>");
  assert.equal(logic.mutateIncludeLine("#include <stdbool.h>"), "#include <stdio.h>");
  assert.equal(logic.mutatePointerLine("    Stack* pStack = 0;").includes("Stack**"), true);
  assert.equal(logic.mutateAddSemi("    if (pStack->top < 0)"), "    if (pStack->top < 0);");
  assert.equal(logic.mutateTypeLine("void Push(Stack* p)", ["void", "Element"]).startsWith("Element "), true);
  assert.equal(logic.isPlausibleSpotType("data"), false);
  assert.equal(logic.isPlausibleSpotType("TreeNode"), true);
  assert.equal(logic.isPlausibleSpotType("int"), true);
  const treeTypes = logic.collectSpotTypes([
    "typedef struct TreeNode TreeNode;",
    "struct TreeNode {",
    "    Element data;",
    "};",
    "TreeNode *pNewNode = NULL;"
  ], "c");
  assert.equal(treeTypes.indexOf("data") === -1, true);
  assert.ok(treeTypes.indexOf("TreeNode") !== -1 || treeTypes.indexOf("Element") !== -1);
  const swapped = logic.mutateTypeLine("    TreeNode *pNewNode = NULL;", ["void", "int", "char", "TreeNode", "Element"]);
  assert.ok(swapped);
  assert.match(swapped, /^\s+(void|int|char|Element)\s*\*?\s*pNewNode/);
  assert.doesNotMatch(swapped, /\bdata\b/);
});

test("spot type mutations never invent fake types like data", () => {
  const src = [
    "typedef int Element;",
    "typedef struct TreeNode {",
    "    Element data;",
    "    struct TreeNode *left;",
    "} TreeNode;",
    "TreeNode* CreateNode(Element item)",
    "{",
    "    TreeNode *pNewNode = (TreeNode*)malloc(sizeof(TreeNode));",
    "    if (pNewNode == NULL) return NULL;",
    "    pNewNode->data = item;",
    "    return pNewNode;",
    "}"
  ].join("\n");
  for (let n = 0; n < 60; n += 1) {
    const out = logic.mutateForSpot(src, "c");
    out.lines.forEach(function (line, i) {
      if (line === out.original[i]) return;
      assert.doesNotMatch(line, /^\s*data\s*\*+\s*[A-Za-z_]/, "must not use data as a type");
      const err = out.errors[i];
      if (err && err.type === "rettype" && err.to) {
        assert.equal(logic.isPlausibleSpotType(err.to), true);
      }
      if (err && err.type === "ident") {
        assert.equal(logic.isPlausibleSpotType(err.from), false);
        assert.equal(logic.isPlausibleSpotType(err.to), false);
      }
    });
  }
});

test("spot finish offers review of picks and missed answers", () => {
  assert.match(html, /finishReviewBtn/);
  assert.match(extractFunction(html, "enterSpotReview"), /reviewing = true/);
  assert.match(extractFunction(html, "returnFromSpotReview"), /finish\.classList\.add\("show"\)/);
  assert.match(extractFunction(html, "renderSpotBoard"), /spotErrorNote/);
  assert.match(extractFunction(html, "renderSpotBoard"), /fb-note/);
  assert.doesNotMatch(extractFunction(html, "renderSpotBoard"), /spot-mark/);
  assert.doesNotMatch(html, /body\.spot-reviewing \.spot-line:hover \.src \{ background: transparent/);
  assert.equal(logic.spotErrorNote({ type: "semi" }).includes("세미콜론"), true);
  assert.equal(logic.spotErrorNote({ type: "insert" }).includes("끼어"), true);
});

test("spot sign mutator flips ++/-- and +/- only", () => {
  assert.equal(logic.mutateSignLine("    i++;"), "    i--;");
  assert.equal(logic.mutateSignLine("    i--;"), "    i++;");
  assert.equal(logic.mutateSignLine("    x = a + b;"), "    x = a - b;");
  assert.equal(logic.mutateSignLine("    x = a - b;"), "    x = a + b;");
  assert.equal(logic.mutateSignLine("    p->n += 1;"), "    p->n -= 1;");
  assert.equal(logic.mutateSignLine("    return 1;"), null);
});

test("spot finish shows time and misses instead of WPM typos", () => {
  const clickFn = extractFunction(html, "handleSpotClick");
  assert.match(clickFn, /setFinishStats\("spot"/);
  assert.match(html, /id="finLabel1"/);
  assert.doesNotMatch(clickFn, /finErr\.textContent = "3"/);
});

test("spot mutations never rewrite protected lines or invent identifier typos", () => {
  const src = [
    "typedef int Element;",
    "int apple;",
    "int banana;",
    "void push(int x);",
    "void pop(int x);",
    "apple = 1;",
    "banana = 2;",
    "push(apple);",
    "pop(banana);"
  ].join("\n");

  for (let n = 0; n < 40; n += 1) {
    const out = logic.mutateForSpot(src, "c");
    const orig = out.original;
    const next = out.lines;
    const errors = out.errors;
    assert.equal(orig[0], next[0], "typedef must stay");
    assert.equal(orig[1], next[1], "declaration must stay");
    assert.equal(orig[2], next[2], "declaration must stay");
    const changed = [];
    for (let i = 0; i < orig.length; i += 1) {
      if (orig[i] !== next[i]) changed.push(i);
    }
    changed.forEach(function (i) {
      assert.ok(errors[i], "changed line must be marked");
    });
    Object.keys(errors).forEach(function (key) {
      const i = Number(key);
      const err = errors[i];
      if (err.type === "ident" || err.type === "func" || err.type === "funcswap") {
        assert.notEqual(err.from, err.to);
        assert.equal(err.from.toLowerCase() === err.to.toLowerCase() && err.from !== err.to, false, "no case-only typo");
        assert.match(src, new RegExp("\\b" + err.to + "\\b"), "replacement must already exist");
        assert.doesNotMatch(err.to, /pstack|Srack/);
      }
      if (err.type === "semi") {
        assert.match(orig[i] || "", /;/);
        assert.equal(next[i].includes(";"), false);
      }
      if (err.type === "addsemi") {
        assert.match(next[i], /;/);
      }
      if (err.type === "include") {
        assert.match(orig[i] || next[i], /#\s*include/);
        assert.notEqual(orig[i] || "", next[i]);
      }
      if (err.type === "insert") {
        assert.ok(i >= orig.length || next[i] !== (orig[i] || ""));
        let depth = 0;
        for (let k = 0; k < i; k += 1) {
          const row = next[k] || "";
          for (let c = 0; c < row.length; c += 1) {
            if (row[c] === "{") depth += 1;
            if (row[c] === "}") depth -= 1;
          }
        }
        assert.ok(depth > 0, "insert must be inside a function body");
      }
    });
  }
});

test("spot mutation always yields at least one real changed line", () => {
  const src = [
    "#include <stdio.h>",
    "typedef int Element;",
    "int apple;",
    "int banana;",
    "void push(int x);",
    "void pop(int x);",
    "apple = banana;",
    "push(apple);"
  ].join("\n");
  const out = logic.mutateForSpot(src, "c");
  const n = Object.keys(out.errors).length;
  assert.ok(n >= 1);
  Object.keys(out.errors).forEach(function (key) {
    const i = Number(key);
    assert.notEqual(out.lines[i], out.original[i]);
  });
});

test("spot HUD tracks remaining errors and clear uses left count", () => {
  assert.match(html, /남은 오류/);
  assert.match(html, /id="gameLeft"/);
  const clickFn = extractFunction(html, "handleSpotClick");
  assert.match(clickFn, /counts\.left <= 0/);
  assert.match(clickFn, /CLEAR/);
});

test("spot allows at most one error per line", () => {
  const src = "int apple;\nint banana;\napple = banana;\n";
  const out = logic.mutateForSpot(src, "c");
  Object.keys(out.errors).forEach(function (key) {
    const i = Number(key);
    const a = out.original[i];
    const b = out.lines[i];
    if (out.errors[i].type === "ident") {
      const fromCount = (a.match(new RegExp("\\b" + out.errors[i].from + "\\b", "g")) || []).length;
      const still = (b.match(new RegExp("\\b" + out.errors[i].from + "\\b", "g")) || []).length;
      assert.ok(fromCount - still <= 1);
    }
  });
});

test("spot errors always differ and non-swap mutations do not camouflage", () => {
  const src = [
    "#include <stdio.h>",
    "typedef int Element;",
    "int apple;",
    "int banana;",
    "void push(int x) {",
    "    apple = 1;",
    "    return apple;",
    "}",
    "void pop(int x) {",
    "    banana = 2;",
    "    return banana;",
    "}",
    "push(apple);",
    "pop(banana);"
  ].join("\n");

  for (let n = 0; n < 80; n += 1) {
    const out = logic.mutateForSpot(src, "c");
    const errKeys = Object.keys(out.errors).map(Number).sort((a, b) => a - b);
    assert.ok(errKeys.length >= 1);
    errKeys.forEach(function (i) {
      const err = out.errors[i];
      assert.ok(out.lines[i] != null);
      if (err.type === "insert") {
        assert.equal(out.original[i], "");
        assert.notEqual(out.lines[i], "");
        let depth = 0;
        for (let k = 0; k < i; k += 1) {
          const row = out.lines[k] || "";
          for (let c = 0; c < row.length; c += 1) {
            if (row[c] === "{") depth += 1;
            if (row[c] === "}") depth -= 1;
          }
        }
        assert.ok(depth > 0, "insert must be inside a function body");
        return;
      }
      if (i < out.original.length) assert.notEqual(out.lines[i], out.original[i]);
      if (err.type === "funcswap" || err.type === "insert" || err.type === "rettype") return;
      if (err.type === "ident" || err.type === "func" || err.type === "semi" || err.type === "include") {
        assert.equal(
          out.lines.some(function (line, j) { return j !== i && line === out.lines[i]; }),
          false,
          "mutated line must not duplicate another current line"
        );
      }
    });
  }
});

test("spot insert copies an existing normal line inside a function body", () => {
  const src = [
    "#include <stdio.h>",
    "void ClearStack(Stack* p) {",
    "    p->top = -1;",
    "    p->count = 0;",
    "    return;",
    "}",
    "void DestroyStack(Stack* p) {",
    "    free(p->stack);",
    "    free(p);",
    "    return;",
    "}"
  ].join("\n");
  for (let n = 0; n < 120; n += 1) {
    const out = logic.mutateForSpot(src, "c");
    Object.keys(out.errors).forEach(function (key) {
      const i = Number(key);
      if (out.errors[i].type !== "insert") return;
      assert.equal(out.original[i], "");
      assert.doesNotMatch(out.lines[i], /printf|puts|debug|spot junk/i);
      const trimmed = String(out.lines[i]).trim();
      const donor = out.lines.some(function (line, j) {
        return j !== i && String(line).trim() === trimmed;
      });
      assert.ok(donor, "inserted line must be copied from existing code");
      let depth = 0;
      for (let k = 0; k < i; k += 1) {
        const row = out.lines[k] || "";
        for (let c = 0; c < row.length; c += 1) {
          if (row[c] === "{") depth += 1;
          if (row[c] === "}") depth -= 1;
        }
      }
      assert.ok(depth > 0);
    });
  }
});

test("spot type pool never includes lowercase field names like front", () => {
  const types = logic.collectSpotTypes([
    "typedef struct {",
    "    int front;",
    "    int rear;",
    "} Queue;",
    "TreeNode* RightTree(TreeNode *bt) {",
    "    return bt->right;",
    "}"
  ], "c");
  assert.equal(types.indexOf("front"), -1);
  assert.equal(types.indexOf("rear"), -1);
  assert.equal(logic.isPlausibleSpotType("front"), false);
  const mutated = logic.mutateTypeLine("TreeNode* RightTree(TreeNode *bt) {", types);
  if (mutated) {
    assert.doesNotMatch(mutated, /^\s*front\s*\*/);
    assert.match(mutated, /^\s*(void|int|char|Queue|TreeNode)\s*\*/);
  }
});

test("swapped function bodies keep enough original lines to infer", () => {
  const src = [
    "void ClearStack(Stack* p) {",
    "    p->top = -1;",
    "    p->count = 0;",
    "    return;",
    "}",
    "void DestroyStack(Stack* p) {",
    "    free(p->stack);",
    "    free(p);",
    "    return;",
    "}"
  ].join("\n");

  for (let n = 0; n < 40; n += 1) {
    const out = logic.mutateForSpot(src, "c");
    const ranges = logic.findFunctionRanges(out.original);
    ranges.forEach(function (range) {
      if (range.body.length < 2) return;
      const intact = range.body.filter(function (i) {
        return out.lines[i] === out.original[i];
      }).length;
      assert.ok(intact >= 1, "at least one body line must stay intact");
    });
  }
});

test("practice complete saves a record; give-up path does not", () => {
  const completeFn = extractFunction(html, "complete");
  assert.match(completeFn, /saveRecord/);
  assert.match(completeFn, /type: "practice"/);
  assert.match(completeFn, /submitReciteGame/);
  assert.match(extractFunction(html, "submitReciteGame"), /type: "game_recite"/);
  assert.equal(extractFunction(html, "giveUpGame").includes("saveRecord"), false);
});

test("visitor count page is read-only while the main page tracks daily and session visits", () => {
  const visitorHtml = fs.readFileSync(path.join(root, "visitors.html"), "utf8");
  assert.match(html, /minji401\.MEMO_TYPE\.daily_v1/);
  assert.match(html, /minji401\.MEMO_TYPE\.session_v1/);
  assert.doesNotMatch(html, /<img src="https:\/\/visitor-badge\.laobi\.icu\/badge/);
  assert.match(html, /href="\.\/visitors\.html"/);
  assert.match(visitorHtml, /page_id=minji401\.MEMO_TYPE\.daily_v1&amp;query_only=true/);
  assert.match(visitorHtml, /page_id=minji401\.MEMO_TYPE\.session_v1&amp;query_only=true/);
  assert.doesNotMatch(visitorHtml, /page_id=minji401\.MEMO_TYPE&amp;/);
  assert.match(visitorHtml, /href="\.\/index\.html"/);

  const helpers = new Function(
    '"use strict";\n' +
      extractFunction(html, "shouldCountVisitorView") + "\n" +
      extractFunction(html, "visitorTodayKey") + "\n" +
      extractFunction(html, "collectVisitorBadgeIds") + "\n" +
      "return { shouldCountVisitorView, collectVisitorBadgeIds };"
  )();
  assert.equal(helpers.shouldCountVisitorView("file:", ""), false);
  assert.equal(helpers.shouldCountVisitorView("http:", "localhost"), false);
  assert.equal(helpers.shouldCountVisitorView("http:", "127.0.0.1"), false);
  assert.equal(helpers.shouldCountVisitorView("https:", "minji401.github.io"), true);

  function memStore() {
    const data = {};
    return {
      getItem: (k) => (k in data ? data[k] : null),
      setItem: (k, v) => { data[k] = String(v); }
    };
  }
  const local = memStore();
  const session1 = memStore();
  const day1 = new Date(2026, 11, 5, 9, 0, 0);
  const day2 = new Date(2026, 11, 6, 9, 0, 0);

  assert.deepEqual(
    helpers.collectVisitorBadgeIds("http:", "localhost", local, session1, day1),
    []
  );
  assert.deepEqual(
    helpers.collectVisitorBadgeIds("https:", "minji401.github.io", local, session1, day1),
    ["minji401.MEMO_TYPE.daily_v1", "minji401.MEMO_TYPE.session_v1"]
  );
  // Same tab reload on day1: neither increments
  assert.deepEqual(
    helpers.collectVisitorBadgeIds("https:", "minji401.github.io", local, session1, day1),
    []
  );
  // New tab/session on day1: only session increments
  const session2 = memStore();
  assert.deepEqual(
    helpers.collectVisitorBadgeIds("https:", "minji401.github.io", local, session2, day1),
    ["minji401.MEMO_TYPE.session_v1"]
  );
  // New tab/session on day2: both increment again
  const session3 = memStore();
  assert.deepEqual(
    helpers.collectVisitorBadgeIds("https:", "minji401.github.io", local, session3, day2),
    ["minji401.MEMO_TYPE.daily_v1", "minji401.MEMO_TYPE.session_v1"]
  );
  // Same tab kept open (or restored) across midnight: both increment, so
  // session count never falls below daily count.
  const day3 = new Date(2026, 11, 7, 0, 5, 0);
  assert.deepEqual(
    helpers.collectVisitorBadgeIds("https:", "minji401.github.io", local, session3, day3),
    ["minji401.MEMO_TYPE.daily_v1", "minji401.MEMO_TYPE.session_v1"]
  );
  // Reload again the same day in that tab: neither increments
  assert.deepEqual(
    helpers.collectVisitorBadgeIds("https:", "minji401.github.io", local, session3, day3),
    []
  );
});

test("mypage practice, recite, and spot tables paginate 6 rows per page with fixed bottom controls", () => {
  assert.match(html, /const MYPAGE_PAGE_SIZE\s*=\s*6/);
  const panelFn = extractFunction(html, "myPagePanelHtml");
  assert.match(panelFn, /renderPagedMyPageTable\("practice"/);
  assert.match(panelFn, /renderPagedMyPageTable\("recite"/);
  assert.match(panelFn, /renderPagedMyPageTable\("spot"/);
  assert.match(extractFunction(html, "renderPagedMyPageTable"), /mypage-table-wrap/);
  assert.match(extractFunction(html, "renderMyPagePagination"), /&lt;/);
  assert.match(extractFunction(html, "renderMyPagePagination"), /&gt;/);
  assert.match(extractFunction(html, "renderMyPage"), /mypage-pagination/);
  assert.match(extractFunction(html, "renderMyPage"), /is-paged/);
  assert.match(html, /\.mypage-panel\.is-paged\s*\{[\s\S]*display:\s*flex/);
  assert.match(html, /\.mypage-table-wrap\s*\{[\s\S]*flex:\s*1\s+1\s+0/);

  const buildPaginationItems = new Function(
    '"use strict";\n' + extractFunction(html, "buildPaginationItems") + "\nreturn buildPaginationItems;"
  )();
  assert.deepEqual(buildPaginationItems(1, 1), [1]);
  assert.deepEqual(buildPaginationItems(1, 5), [1, 2, 3, 4, 5]);
  assert.deepEqual(buildPaginationItems(1, 10), [1, 2, 3, "...", 10]);
  assert.deepEqual(buildPaginationItems(5, 10), [1, "...", 4, 5, 6, "...", 10]);
  assert.deepEqual(buildPaginationItems(10, 10), [1, "...", 8, 9, 10]);
});

test("mypage code trend shows one selected graph with top dropdown and fits viewport without scroll", () => {
  const panelFn = extractFunction(html, "myPagePanelHtml");
  assert.match(panelFn, /class="mypage-trend-head"/);
  assert.match(panelFn, /id="mypageTrendSelect"/);
  assert.doesNotMatch(panelFn, /날짜별 평균 WPM/);
  assert.doesNotMatch(panelFn, /mypage-line-block"><b>/);
  assert.match(extractFunction(html, "renderMyPage"), /mypageTrendSelect/);
  assert.match(extractFunction(html, "renderMyPage"), /is-trend/);
  assert.match(html, /#mypageBody\s*\{[\s\S]*flex:\s*1/);
  assert.match(html, /\.mypage-panel\.is-trend\s*\{[\s\S]*display:\s*flex/);
});

test("mypage keyHits, keyAcc, and keySpeed sort descending with compact hit labels and hover detail", () => {
  const panelFn = extractFunction(html, "myPagePanelHtml");
  assert.match(panelFn, /tab === "keyHits"[\s\S]*formatCompactHits[\s\S]*compareKeyHits[\s\S]*formatExactHits/);
  assert.match(panelFn, /tab === "keyAcc"[\s\S]*compareKeyAcc/);
  assert.match(panelFn, /tab === "keySpeed"[\s\S]*compareKeySpeed/);
  assert.match(extractFunction(html, "renderKeyStatGrid"), /data-tip=/);
  assert.match(html, /\.mypage-key-grid \.item\.has-tip:hover::after/);

  const state = {
    keyStats: {
      a: { hits: 10, correct: 10, wrong: 0, totalMs: 2000, timedHits: 10 },
      b: { hits: 25, correct: 20, wrong: 5, totalMs: 2000, timedHits: 20 },
      c: { hits: 25, correct: 25, wrong: 0, totalMs: 2500, timedHits: 25 },
      d: { hits: 10, correct: 8, wrong: 2, totalMs: 2400, timedHits: 8 }
    }
  };
  const helpers = new Function(
    "state",
    '"use strict";\n' +
      extractFunction(html, "isTrackableKey") + "\n" +
      extractFunction(html, "keyStatEntries") + "\n" +
      extractFunction(html, "keyAccuracy") + "\n" +
      extractFunction(html, "keySpeed") + "\n" +
      extractFunction(html, "formatCompactHits") + "\n" +
      extractFunction(html, "formatExactHits") + "\n" +
      extractFunction(html, "compareKeyHits") + "\n" +
      extractFunction(html, "compareKeyAcc") + "\n" +
      extractFunction(html, "compareKeySpeed") + "\n" +
      "return { keyStatEntries, formatCompactHits, formatExactHits, compareKeyHits, compareKeyAcc, compareKeySpeed };"
  )(state);

  assert.deepEqual(helpers.keyStatEntries().sort(helpers.compareKeyHits), ["b", "c", "a", "d"]);
  assert.deepEqual(helpers.keyStatEntries().sort(helpers.compareKeyAcc), ["a", "c", "b", "d"]);
  assert.deepEqual(helpers.keyStatEntries().sort(helpers.compareKeySpeed), ["b", "c", "a", "d"]);
  assert.deepEqual(helpers.keyStatEntries(), ["a", "b", "c", "d"]);

  assert.equal(helpers.formatCompactHits(704), "704타");
  assert.equal(helpers.formatCompactHits(9999), "9999타");
  assert.equal(helpers.formatCompactHits(54321), "5만타");
  assert.equal(helpers.formatCompactHits(305000), "30만타");
  assert.equal(helpers.formatCompactHits(4001234), "400만타");
  assert.equal(helpers.formatCompactHits(226692428), "2억타");
  assert.equal(helpers.formatExactHits(661053638), "661,053,638타");
});

test("visitor history recording computes midnight KST daily diffs cleanly", () => {
  const sampleSvg =
    '<svg xmlns="http://www.w3.org/2000/svg"><g><text>Daily</text><text>Daily</text><text>9</text><text>9</text></g></svg>';
  assert.equal(parseVisitorBadgeSvg(sampleSvg), 9);
  assert.equal(parseVisitorBadgeSvg("<svg><text>Session</text><text>1,234</text></svg>"), 1234);
  assert.throws(() => parseVisitorBadgeSvg("<svg><text>error</text></svg>"));

  // The scheduled timestamp at 00:00 KST maps to the previous KST calendar date.
  const scheduledAt = Date.parse("2026-12-09T15:00:00Z");
  assert.equal(resolveRecordDate(new Date(scheduledAt), "schedule"), "2026-12-09");
  // Manual run at 2026-12-09 11:50 KST = 2026-12-09 02:50 UTC -> records 2026-12-09
  assert.equal(resolveRecordDate(new Date("2026-12-09T02:50:00Z"), "workflow_dispatch"), "2026-12-09");
  // External on-time trigger: snaps to nearest KST midnight, tolerating early/late seconds.
  assert.equal(resolveRecordDate(new Date("2026-12-11T15:00:03Z"), "midnight"), "2026-12-11");
  assert.equal(resolveRecordDate(new Date("2026-12-11T14:59:57Z"), "midnight"), "2026-12-11");
  assert.equal(resolveRecordDate(new Date("2026-12-11T15:20:00Z"), "midnight"), "2026-12-11");
  // A late GitHub cron run (16:22 KST) must not overwrite an on-time midnight record.
  const recorded = { entries: [{ date: "2026-12-11", dailyTotal: 15, sessionTotal: 15 }] };
  assert.equal(shouldSkipRecord(recorded, "2026-12-11", "schedule"), true);
  assert.equal(shouldSkipRecord(recorded, "2026-12-12", "schedule"), false);
  assert.equal(shouldSkipRecord(recorded, "2026-12-11", "midnight"), false);
  assert.equal(shouldSkipRecord(recorded, "2026-12-11", "workflow_dispatch"), false);

  // Starting from empty history (prior baseline = 0)
  const day1 = applyVisitorSnapshot({ entries: [] }, {
    date: "2026-12-08",
    dailyTotal: 5,
    sessionTotal: 5,
    updatedAt: "2026-12-09T00:00:00+09:00"
  });
  assert.deepEqual(day1.entries, [
    { date: "2026-12-08", daily: 5, session: 5, dailyTotal: 5, sessionTotal: 5 }
  ]);

  // Day 2 subtracts Day 1 cumulative totals
  const day2 = applyVisitorSnapshot(day1, {
    date: "2026-12-09",
    dailyTotal: 9,
    sessionTotal: 10,
    updatedAt: "2026-12-09T11:50:00+09:00"
  });
  assert.deepEqual(day2.entries[1], {
    date: "2026-12-09",
    daily: 4,
    session: 5,
    dailyTotal: 9,
    sessionTotal: 10
  });

  // Re-recording the same day at midnight is idempotent against previous day's baseline
  const day2Final = applyVisitorSnapshot(day2, {
    date: "2026-12-09",
    dailyTotal: 12,
    sessionTotal: 16,
    updatedAt: "2026-12-10T00:00:00+09:00"
  });
  assert.equal(day2Final.entries.length, 2);
  assert.deepEqual(day2Final.entries[1], {
    date: "2026-12-09",
    daily: 7,
    session: 11,
    dailyTotal: 12,
    sessionTotal: 16
  });

  const seeded = JSON.parse(fs.readFileSync(path.join(root, "visitor-history.json"), "utf8"));
  assert.equal(seeded.entries[0].date, "2026-12-08");
  assert.equal(seeded.entries[0].daily, 5);
  assert.equal(seeded.entries[0].session, 5);
  assert.equal(seeded.entries[1].date, "2026-12-09");
  assert.equal(seeded.entries[1].daily, seeded.entries[1].dailyTotal - 5);
  assert.equal(seeded.entries[1].session, seeded.entries[1].sessionTotal - 5);

  const workflow = fs.readFileSync(path.join(root, ".github/workflows/record-visitors.yml"), "utf8");
  assert.match(workflow, /cron:\s*"0 15 \* \* \*"/);
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /inputs\.mode == 'midnight'/);
  assert.match(workflow, /node scripts\/record-visitors\.mjs/);
});

test("visitors page renders overlaid 1st-quadrant graph with horizontal top-left cards and compression", () => {
  const visitorHtml = fs.readFileSync(path.join(root, "visitors.html"), "utf8");
  assert.match(visitorHtml, /\.cards\s*\{[\s\S]*flex-direction:\s*row[\s\S]*justify-content:\s*flex-start/);
  assert.match(visitorHtml, /\.chart-stage\s*\{[\s\S]*padding:\s*0\s+12px/);
  assert.match(visitorHtml, /id="visitorChartHost"/);

  const helpers = new Function(
    '"use strict";\n' +
      extractFunction(visitorHtml, "escHtml") + "\n" +
      extractFunction(visitorHtml, "sampleIndices") + "\n" +
      extractFunction(visitorHtml, "buildYAxisTicks") + "\n" +
      extractFunction(visitorHtml, "normalizeHistoryEntries") + "\n" +
      extractFunction(visitorHtml, "formatAxisDate") + "\n" +
      extractFunction(visitorHtml, "computeSpanDays") + "\n" +
      extractFunction(visitorHtml, "renderVisitorComparisonChart") + "\n" +
      "return { sampleIndices, buildYAxisTicks, normalizeHistoryEntries, renderVisitorComparisonChart };"
  )();

  // Compression keeps exact first, exact last, and evenly spaced intermediates
  assert.deepEqual(helpers.sampleIndices(5, 6), [0, 1, 2, 3, 4]);
  const sampled = helpers.sampleIndices(100, 6);
  assert.equal(sampled.length, 6);
  assert.equal(sampled[0], 0);
  assert.equal(sampled[sampled.length - 1], 99);
  assert.deepEqual(sampled, [0, 20, 40, 59, 79, 99]);

  // Y-axis ticks start at 0 with clean integers
  const yTicks = helpers.buildYAxisTicks(5);
  assert.equal(yTicks.ticks[0], 0);
  assert.ok(yTicks.yMax >= 5);
  assert.equal(yTicks.ticks[yTicks.ticks.length - 1], yTicks.yMax);

  // Overlaid chart starts at (0, 0) in 1st quadrant and draws both series in one SVG
  const seeded = JSON.parse(fs.readFileSync(path.join(root, "visitor-history.json"), "utf8"));
  const entries = helpers.normalizeHistoryEntries(seeded);
  const chart = helpers.renderVisitorComparisonChart(entries);
  assert.equal(chart.coords[0].p.origin, true);
  assert.equal(chart.coords[0].x, chart.bounds.originX);
  assert.equal(chart.coords[0].yDaily, chart.bounds.originY);
  assert.equal(chart.coords[0].ySession, chart.bounds.originY);
  assert.match(chart.html, /class="line-daily"/);
  assert.match(chart.html, /class="line-session"/);
  assert.match(chart.html, /class="dot-overlap-outer"/);
  assert.equal(chart.compressed, false);

  // Large dataset (60 days) compresses visible dots while fitting within bounds
  const manyEntries = Array.from({ length: 60 }, (_, i) => ({
    date: "2026-01-" + String((i % 28) + 1).padStart(2, "0") + (i >= 28 ? "" : ""),
    daily: (i % 7) + 1,
    session: (i % 9) + 2,
    dailyTotal: (i + 1) * 3,
    sessionTotal: (i + 1) * 5
  })).map((item, i) => {
    const d = new Date(Date.UTC(2026, 0, 1 + i));
    return {
      ...item,
      date: d.toISOString().slice(0, 10)
    };
  });
  const bigChart = helpers.renderVisitorComparisonChart(manyEntries);
  assert.equal(bigChart.compressed, true);
  const lastCoord = bigChart.coords[bigChart.coords.length - 1];
  assert.ok(Math.abs(lastCoord.x - (bigChart.bounds.originX + bigChart.bounds.innerW)) < 0.01);
});
