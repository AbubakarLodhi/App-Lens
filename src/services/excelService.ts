import ExcelJS from "exceljs";
import * as XLSX from "xlsx";
import { getTestCaseScanUrl, explainTestTitle } from "./testCaseGenerator";
import type { TestCase, TestPriority, TestStatus, TestSuite, TestType } from "../types";
import { PRIORITY_LABELS, TEST_SUITE_LABELS } from "../types";

export const TEMPLATE_HEADERS = [
  "Test ID",
  "Suite",
  "Module",
  "Title",
  "Description",
  "Priority",
  "Preconditions",
  "Test Steps",
  "Expected Result",
  "Status",
  "Comments/Ticket",
] as const;

const HEADER_ROW = 3;
const DATA_START_ROW = 4;

const HEADER_FILL: ExcelJS.Fill = {
  type: "pattern",
  pattern: "solid",
  fgColor: { argb: "FFDBEAFE" },
};

const META_FILL: ExcelJS.Fill = {
  type: "pattern",
  pattern: "solid",
  fgColor: { argb: "FFF0FDF4" },
};

function exportPriority(priority: TestPriority): string {
  return PRIORITY_LABELS[priority];
}

function exportStatus(status: TestStatus): string {
  if (status === "pass") return "Pass";
  if (status === "fail") return "Fail";
  if (status === "skipped") return "Skip";
  if (status === "blocked") return "Blocked";
  return "Not Executed";
}

function inferScanUrlFromCases(testCases: TestCase[]): string {
  for (const tc of testCases) {
    const url = getTestCaseScanUrl(tc);
    if (url) return url;
  }
  return "";
}

function styleHeaderRow(row: ExcelJS.Row) {
  row.height = 22;
  row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
    if (colNumber > TEMPLATE_HEADERS.length) return;
    cell.font = { bold: true, size: 11 };
    cell.fill = HEADER_FILL;
    cell.alignment = { vertical: "middle", wrapText: true };
    cell.border = {
      top: { style: "thin", color: { argb: "FFBFDBFE" } },
      left: { style: "thin", color: { argb: "FFBFDBFE" } },
      bottom: { style: "thin", color: { argb: "FFBFDBFE" } },
      right: { style: "thin", color: { argb: "FFBFDBFE" } },
    };
  });
}

function applyColumnWidths(sheet: ExcelJS.Worksheet) {
  sheet.columns = [
    { width: 12 },
    { width: 14 },
    { width: 18 },
    { width: 34 },
    { width: 42 },
    { width: 12 },
    { width: 28 },
    { width: 42 },
    { width: 36 },
    { width: 14 },
    { width: 36 },
  ];
}

function addMetaRows(sheet: ExcelJS.Worksheet, scanUrl: string) {
  const titleRow = sheet.getRow(1);
  titleRow.getCell(1).value = "AppLens Web Scan Export";
  titleRow.getCell(1).font = { bold: true, size: 13, color: { argb: "FF1E40AF" } };
  titleRow.getCell(9).value = "Exported";
  titleRow.getCell(9).font = { bold: true };
  titleRow.getCell(10).value = new Date().toLocaleString();
  titleRow.getCell(10).alignment = { wrapText: true };

  const urlRow = sheet.getRow(2);
  urlRow.getCell(1).value = "Scan URL";
  urlRow.getCell(1).font = { bold: true };
  urlRow.getCell(2).value = scanUrl || "—";
  urlRow.getCell(2).alignment = { wrapText: true };
  sheet.mergeCells(2, 2, 2, 8);

  [titleRow, urlRow].forEach((row) => {
    row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      if (colNumber > 11) return;
      cell.fill = META_FILL;
    });
  });
}

function fillDataRow(row: ExcelJS.Row, tc: TestCase, index: number) {
  row.getCell(1).value = tc.testId || `TC-${index + 1}`;
  row.getCell(2).value = TEST_SUITE_LABELS[tc.suite];
  row.getCell(3).value = tc.module;
  row.getCell(4).value = tc.title;
  row.getCell(5).value = tc.description;
  row.getCell(6).value = exportPriority(tc.priority);
  row.getCell(7).value = tc.preconditions;
  row.getCell(8).value = tc.steps;
  row.getCell(9).value = tc.expectedResult;
  row.getCell(10).value = exportStatus(tc.status);
  row.getCell(11).value = tc.notes;

  row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
    if (colNumber > 11) return;
    cell.alignment = { vertical: "top", wrapText: colNumber >= 4 && colNumber <= 9 };
  });
}

function addResultsSheet(workbook: ExcelJS.Workbook, testCases: TestCase[], scanUrl: string) {
  const passed = testCases.filter((tc) => tc.status === "pass").length;
  const failed = testCases.filter((tc) => tc.status === "fail").length;
  const skipped = testCases.filter((tc) => tc.status === "skipped").length;
  const blocked = testCases.filter((tc) => tc.status === "blocked").length;
  const notRun = testCases.filter((tc) => tc.status === "not-run").length;
  const executed = passed + failed;
  const passRate = executed > 0 ? Math.round((passed / executed) * 100) : 0;

  const sheet = workbook.addWorksheet("Results");
  applyColumnWidths(sheet);

  const rows: Array<[string, string | number]> = [
    ["Scan URL", scanUrl || "—"],
    ["Total Test Cases", testCases.length],
    ["Passed", passed],
    ["Failed", failed],
    ["Skipped", skipped],
    ["Blocked", blocked],
    ["Not Executed", notRun],
    ["Pass Rate", `${passRate}%`],
    ["Exported At", new Date().toLocaleString()],
  ];

  rows.forEach(([label, value], index) => {
    const row = sheet.getRow(index + 1);
    row.getCell(1).value = label;
    row.getCell(1).font = { bold: true };
    row.getCell(2).value = value;
    row.getCell(2).alignment = { wrapText: true };
  });

  sheet.getColumn(1).width = 22;
  sheet.getColumn(2).width = 56;
}

function buildWebScanWorkbook(testCases: TestCase[], scanUrl: string): ExcelJS.Workbook {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "AppLens";
  workbook.created = new Date();

  const sheet = workbook.addWorksheet("Test Cases");
  applyColumnWidths(sheet);
  addMetaRows(sheet, scanUrl);

  const headerRow = sheet.getRow(HEADER_ROW);
  TEMPLATE_HEADERS.forEach((header, index) => {
    headerRow.getCell(index + 1).value = header;
  });
  styleHeaderRow(headerRow);

  testCases.forEach((tc, index) => {
    const row = sheet.getRow(DATA_START_ROW + index);
    fillDataRow(row, tc, index);
  });

  addResultsSheet(workbook, testCases, scanUrl);
  return workbook;
}

async function downloadWorkbook(workbook: ExcelJS.Workbook, filename: string) {
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function normalizeSuite(value: string): TestSuite {
  const v = value.toLowerCase().trim();
  if (v === "smoke") return "smoke";
  if (v === "sanity") return "sanity";
  return "regression";
}

function normalizeType(value: string): TestType {
  const v = value.toLowerCase().trim();
  if (v === "positive") return "positive";
  if (v === "negative") return "negative";
  if (v === "ui/ux" || v === "ui-ux" || v === "uiux") return "ui-ux";
  if (v === "functional") return "functional";
  return "general";
}

function normalizePriority(value: string): TestPriority {
  const v = value.toLowerCase().trim();
  if (v === "critical") return "critical";
  if (v === "high") return "high";
  if (v === "low") return "low";
  if (v === "normal" || v === "smoke") return "medium";
  return "medium";
}

function normalizeStatus(value: string): TestStatus {
  const v = value.toLowerCase().trim();
  if (v === "pass" || v === "passed") return "pass";
  if (v === "fail" || v === "failed") return "fail";
  if (v === "blocked") return "blocked";
  if (v === "skip" || v === "skipped") return "skipped";
  if (v === "not executed" || v === "not run" || v === "not-run") return "not-run";
  return "not-run";
}

function pickRowValue(row: Record<string, string>, keys: string[]): string {
  for (const key of keys) {
    const value = row[key];
    if (value !== undefined && value !== null && String(value).trim() !== "") {
      return String(value);
    }
  }
  return "";
}

function findStatusColumn(row: Record<string, string>): string {
  const direct = pickRowValue(row, ["Status", "status"]);
  if (direct) return direct;

  for (const key of Object.keys(row)) {
    if (key.toLowerCase().startsWith("status")) {
      return String(row[key] ?? "");
    }
  }

  return "";
}

function rowToTestCase(
  row: Record<string, string>,
  projectId: string,
  index: number,
): Omit<TestCase, "id" | "createdAt" | "updatedAt"> {
  const suiteRaw = pickRowValue(row, ["Suite", "Type", "suite"]);
  const statusRaw = findStatusColumn(row);
  const scanUrl = pickRowValue(row, ["Scan URL", "scanUrl", "URL", "url"]);
  const priorityRaw =
    pickRowValue(row, ["Priority", "priority"]) ||
    pickRowValue(row, ["Severity", "severity"]);

  const title = pickRowValue(row, ["Title", "title"]) || "Untitled";
  const descriptionRaw = pickRowValue(row, ["Description", "description"]);

  return {
    projectId,
    testId: pickRowValue(row, ["Test ID", "ID", "testId"]) || `TC-${index + 1}`,
    suite: normalizeSuite(suiteRaw || "regression"),
    type: normalizeType(pickRowValue(row, ["Test Type", "Case Type", "type"])),
    module: pickRowValue(row, ["Module", "module"]),
    component: pickRowValue(row, ["Component", "component"]),
    title,
    description: descriptionRaw || explainTestTitle(title),
    preconditions: pickRowValue(row, ["Preconditions", "preconditions"]),
    steps: pickRowValue(row, ["Test Steps", "Steps", "steps"]),
    expectedResult: pickRowValue(row, ["Expected Result", "expectedResult"]),
    priority: normalizePriority(priorityRaw || "medium"),
    status: normalizeStatus(statusRaw || "not-run"),
    lastRunAt: pickRowValue(row, ["Last Run", "lastRunAt"]) || null,
    scanUrl: scanUrl || null,
    notes: pickRowValue(row, ["Comments/Ticket", "Comments", "Notes", "notes", "Ticket"]),
  };
}

function findTestCaseSheet(workbook: XLSX.WorkBook): string {
  const preferred = workbook.SheetNames.find(
    (name) =>
      name.toLowerCase() === "test cases" ||
      name.toLowerCase().startsWith("iteration"),
  );
  return preferred ?? workbook.SheetNames[0];
}

function sheetRowsSkipMeta(sheet: XLSX.WorkSheet): Record<string, string>[] {
  const rows = XLSX.utils.sheet_to_json<Record<string, string>>(sheet, { defval: "" });
  return rows.filter((row) =>
    pickRowValue(row, ["Test ID", "ID", "Title", "title"]),
  );
}

export async function exportTestCasesToExcel(
  testCases: TestCase[],
  filename = "applens-test-cases.xlsx",
  scanUrl?: string,
) {
  const resolvedUrl = scanUrl?.trim() || inferScanUrlFromCases(testCases);
  const workbook = buildWebScanWorkbook(testCases, resolvedUrl);
  await downloadWorkbook(workbook, filename);
}

export function importTestCasesFromExcel(
  file: File,
  projectId: string,
): Promise<Omit<TestCase, "id" | "createdAt" | "updatedAt">[]> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const data = new Uint8Array(e.target?.result as ArrayBuffer);
        const workbook = XLSX.read(data, { type: "array" });
        const sheetName = findTestCaseSheet(workbook);
        const sheet = workbook.Sheets[sheetName];
        const json = sheetRowsSkipMeta(sheet);

        const imported = json.map((row, index) => rowToTestCase(row, projectId, index));
        resolve(imported);
      } catch (err) {
        reject(err);
      }
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(file);
  });
}

export async function downloadExcelTemplate(filename = "applens-test-case-template.xlsx") {
  const sampleUrl = "https://example.com";
  const now = new Date().toISOString();
  const templateCases: TestCase[] = [
    {
      id: "template-1",
      projectId: "",
      testId: "TC-1",
      suite: "smoke",
      type: "positive",
      module: "Page Load",
      component: "Document",
      title: "Page loads successfully",
      description: explainTestTitle("Page loads successfully"),
      preconditions: "Browser open, network available",
      steps: "1. Navigate to scan URL\n2. Wait for page to load",
      expectedResult: "Page loads with title displayed",
      priority: "critical",
      status: "pass",
      lastRunAt: now,
      scanUrl: sampleUrl,
      notes: "Auto-generated from scan",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "template-2",
      projectId: "",
      testId: "TC-2",
      suite: "sanity",
      type: "functional",
      module: "Navigation",
      component: "Links",
      title: "All links are reachable",
      description: explainTestTitle("All links are reachable"),
      preconditions: "Page loaded",
      steps: "1. Open scan URL\n2. Verify links respond successfully",
      expectedResult: "All links return success status",
      priority: "high",
      status: "not-run",
      lastRunAt: null,
      scanUrl: sampleUrl,
      notes: "",
      createdAt: now,
      updatedAt: now,
    },
  ];

  const workbook = buildWebScanWorkbook(templateCases, sampleUrl);
  await downloadWorkbook(workbook, filename);
}
