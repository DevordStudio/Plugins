import test from "node:test";
import assert from "node:assert/strict";
import { AGE_QUESTIONS, buildAgeAnswers, checkCover, imageInfo, summarizeDraft, summarizeManualTest, summarizeRun } from "../src/draft.js";

const allNo = Object.fromEntries(AGE_QUESTIONS.filter((q) => !q.parent).map((q) => [q.key, false]));

test("анкета: полный набор ответов, зависимые вопросы пустые", () => {
  const result = buildAgeAnswers(allNo);
  assert.equal(Object.keys(result).length, AGE_QUESTIONS.length);
  assert.equal(result.violence, false);
  assert.equal(result.violence_context, null);
});

test("анкета: пропуски, лишнее и неполное «да» не проходят", () => {
  const { fear, ...rest } = allNo;
  assert.throws(() => buildAgeAnswers(rest), /fear/);
  assert.throws(() => buildAgeAnswers({ ...allNo, nope: true }), /nope/);
  assert.throws(() => buildAgeAnswers({ ...allNo, violence: true }), /violence_context.*violence_gore/);
  assert.throws(() => buildAgeAnswers({ ...allNo, violence_gore: false }), /только при violence/);
});

const png = (width, height) => {
  const buffer = Buffer.alloc(32);
  buffer.writeUInt32BE(0x89504e47, 0);
  buffer.writeUInt32BE(width, 16);
  buffer.writeUInt32BE(height, 20);
  return imageInfo(buffer);
};

test("обложки: размер и пропорции", () => {
  checkCover("thumbnail_16_9", png(1600, 900));
  assert.throws(() => checkCover("thumbnail_16_9", png(1000, 562)), /не меньше/);
  assert.throws(() => checkCover("thumbnail_1_1", png(1024, 900)), /пропорции/);
  assert.throws(() => imageInfo(Buffer.from("GIF89a")), /PNG или JPEG/);
});

test("проверка: рекомендация про размер файла не считается проблемой", () => {
  const run = { status: "passed", checks: [
    { name: "individual_file_size_recommended", passed: false, severity: "warning" },
    { name: "sdk_script_loaded", passed: false, severity: "error" }, { name: "ok", passed: true }] };
  const result = summarizeRun(run);
  assert.deepEqual(result.skipped, ["individual_file_size_recommended"]);
  assert.deepEqual(result.problems.map((p) => p.name), ["sdk_script_loaded"]);
});

test("черновик: прочерк вместо описания рекламы считается незаполненным", () => {
  const summary = summarizeDraft({ id: 1, title: "T", version_status: "pending", draft_version: {
    status_state: "details_ready", rewarded_ads_description: "—", interstitial_ads_description: "After a stage", music_absent: true, details: {} } });
  assert.ok(summary.missing.includes("details: rewarded_ads"));
  assert.ok(!summary.missing.includes("details: interstitial_ads"));
  assert.equal(summary.ready, false);
});

const SECTIONS = ["startup", "aspect_ratio", "audio", "pause_resume", "cloud_save", "gameplay", "ui", "mobile"];
const checklist = (passed, archiveId = 7) => ({ version: 2, archiveId, completedAt: passed === 8 ? 1798001994340 : null,
  sections: Object.fromEntries(SECTIONS.slice(0, passed).map((name) => [name, { status: "passed" }])) });

test("ручной тест: засчитывается только полный и только на текущей сборке", () => {
  assert.equal(summarizeManualTest({}).status, "not_started");
  assert.deepEqual(summarizeManualTest({ manual_test_checklist: checklist(8), archive: { id: 7 } }), { status: "passed", passed: "8/8", completed_at: "2026-12-23T04:59:54.340Z" });
  const partly = summarizeManualTest({ manual_test_checklist: checklist(3), archive: { id: 7 } });
  assert.deepEqual([partly.status, partly.passed, Object.keys(partly.sections).length], ["in_progress", "3/8", 3]);
  assert.equal(summarizeManualTest({ manual_test_checklist: checklist(8), archive: { id: 9 } }).status, "other_build");
});

test("черновик: до отправки нужен ручной тест, замечания модерации видны", () => {
  const version = { status_state: "manual_test_ready", music_absent: true, details: {}, archive: { id: 9, validation_status: "passed" }, manual_test_checklist: checklist(8),
    rejection_comment: "Fix the pause" };
  const summary = summarizeDraft({ id: 1, title: "T", version_status: "revision", draft_version: version,
    latest_rejection_log: { comment: "x".repeat(3000), from_status: "review", to_status: "revision", actor_type: "mcplay_tester", created_at: "2026-12-17" } });
  assert.ok(summary.missing.includes("manual_test: пройден на другой сборке, для текущей нужен заново"));
  assert.equal(summary.moderation.rejection_comment, "Fix the pause");
  assert.equal(summary.moderation.last_rejection.comment.length, 1501);
  assert.equal(summarizeDraft({ id: 1, title: "T", draft_version: { details: {} } }).moderation, undefined);
  assert.match(summarizeRun({ status: "running" }).hint, /run_verification/);
});
