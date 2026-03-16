#!/usr/bin/env node

import "dotenv/config";
import { program } from "commander";
import chalk from "chalk";
import Table from "cli-table3";
import * as readline from "readline";

// ─── Configuration ────────────────────────────────────────────────────────────

const BASE_URL = process.env.CANVAS_BASE_URL?.replace(/\/$/, "") || "";
const TOKEN = process.env.CANVAS_TOKEN || "";

// ─── HTTP helpers ─────────────────────────────────────────────────────────────

/**
 * Fetch a single page from the Canvas API.
 * Returns { data, nextUrl } where nextUrl is null when there are no more pages.
 */
async function fetchPage(url) {
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      Accept: "application/json",
    },
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    let msg = `Canvas API error ${res.status} ${res.statusText}`;
    try {
      const json = JSON.parse(body);
      if (json.errors) {
        msg += ": " + json.errors.map((e) => e.message).join(", ");
      } else if (json.message) {
        msg += ": " + json.message;
      }
    } catch {
      if (body) msg += `: ${body.slice(0, 120)}`;
    }
    throw new ApiError(msg, res.status);
  }

  const data = await res.json();

  // Follow Canvas pagination via Link header
  const link = res.headers.get("link") || "";
  const nextMatch = link.match(/<([^>]+)>;\s*rel="next"/);
  const nextUrl = nextMatch ? nextMatch[1] : null;

  return { data, nextUrl };
}

/**
 * Fetch ALL pages for a paginated endpoint, following Link: next headers.
 */
async function fetchAll(url) {
  const results = [];
  let currentUrl = url;

  while (currentUrl) {
    const { data, nextUrl } = await fetchPage(currentUrl);
    if (Array.isArray(data)) {
      results.push(...data);
    } else {
      return data;
    }
    currentUrl = nextUrl;
    if (currentUrl) {
      process.stdout.write(chalk.dim("  ...fetching next page\n"));
    }
  }

  return results;
}

class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

// ─── Validation ───────────────────────────────────────────────────────────────

function validateConfig() {
  const errors = [];
  if (!BASE_URL) {
    errors.push(
      "  * CANVAS_BASE_URL is not set  (e.g. https://canvas.instructure.com)"
    );
  }
  if (!TOKEN) {
    errors.push(
      "  * CANVAS_TOKEN is not set  (Canvas -> Account -> Settings -> New Access Token)"
    );
  }
  if (errors.length) {
    console.error(chalk.red.bold("\nERROR:  Missing required environment variables:\n"));
    errors.forEach((e) => console.error(chalk.red(e)));
    console.error(
      chalk.dim(
        "\nAdd them to your .env file:\n" +
          "  CANVAS_BASE_URL=https://your-institution.instructure.com\n" +
          "  CANVAS_TOKEN=your_token_here\n"
      )
    );
    process.exit(1);
  }
}

// ─── Formatters ───────────────────────────────────────────────────────────────

function truncate(str, max = 60) {
  if (!str) return chalk.dim("-");
  const clean = String(str).replace(/\s+/g, " ").trim();
  return clean.length > max ? clean.slice(0, max - 1) + "..." : clean;
}

function formatDate(iso) {
  if (!iso) return chalk.dim("-");
  return new Date(iso).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

// ─── Error handler ────────────────────────────────────────────────────────────

function handleError(err) {
  if (err instanceof ApiError) {
    console.error(chalk.red.bold("\nERROR:  API Error: ") + chalk.red(err.message));
    if (err.status === 401) {
      console.error(
        chalk.dim(
          "\n  Your token may be expired or invalid.\n" +
            "  Regenerate it in Canvas -> Account -> Settings -> New Access Token.\n"
        )
      );
    } else if (err.status === 404) {
      console.error(
        chalk.dim(
          "\n  Course or resource not found.\n" +
            "  Double-check the course ID and that you have access to it.\n"
        )
      );
    } else if (err.status === 403) {
      console.error(
        chalk.dim(
          "\n  Permission denied.\n" +
            "  Instructors or admins may have restricted access to this resource.\n"
        )
      );
    }
  } else if (
    err.cause?.code === "ENOTFOUND" ||
    err.cause?.code === "ECONNREFUSED"
  ) {
    console.error(
      chalk.red.bold("\nERROR:  Network Error: ") + chalk.red(err.message)
    );
    console.error(
      chalk.dim(
        "\n  Could not reach Canvas. Check CANVAS_BASE_URL and your internet connection.\n"
      )
    );
  } else {
    console.error(
      chalk.red.bold("\nERROR:  Unexpected Error: ") + chalk.red(err.message)
    );
  }
  process.exit(1);
}

// ─── Command 1: search ────────────────────────────────────────────────────────
// Endpoint: GET /api/v1/courses
// Lists/searches courses by keyword. Follows pagination via Link headers.

async function cmdSearch(keyword, opts) {
  validateConfig();

  const params = new URLSearchParams({ per_page: 20 });
  if (keyword) params.set("search_term", keyword);

  // Append include[] directly to avoid URLSearchParams encoding brackets as %5B%5D
  const url = `${BASE_URL}/api/v1/courses?${params}&include[]=term`;

  const label = keyword ? `matching "${keyword}"` : "all courses";
  console.log(chalk.cyan.bold(`\n>>  Searching Canvas for ${label}...\n`));

  let courses;
  try {
    courses = await fetchAll(url);
  } catch (err) {
    handleError(err);
  }

  if (!courses.length) {
    console.log(chalk.yellow("  No courses found matching that keyword.\n"));
    return;
  }

  // Canvas's search_term matches on many hidden fields (SIS ID, teachers, etc.)
  // so filter client-side to only show courses whose name or code matches.
  const filtered = keyword
    ? courses.filter((c) => {
        const term = keyword.toLowerCase();
        return (
          c.name?.toLowerCase().includes(term) ||
          c.course_code?.toLowerCase().includes(term)
        );
      })
    : courses;

  const named = filtered.filter((c) => c.name?.trim());

  if (!named.length) {
    console.log(chalk.yellow("  No courses with names found matching that keyword.\n"));
    return;
  }

  const table = new Table({
    head: [
      chalk.bold("ID"),
      chalk.bold("Course Name"),
      chalk.bold("Code"),
      chalk.bold("Term"),
      chalk.bold("Starts"),
      chalk.bold("Ends"),
    ],
    colWidths: [10, 38, 18, 18, 14, 14],
    style: { head: [], border: ["grey"] },
    wordWrap: true,
  });

  for (const c of named) {
    table.push([
      chalk.dim(String(c.id)),
      chalk.white(truncate(c.name, 34)),
      chalk.cyan(truncate(c.course_code, 16)),
      chalk.dim(truncate(
        (c.term?.start_at || c.term?.end_at) ? c.term.name : "-",
        16
      )),
      formatDate(c.start_at),
      formatDate(c.end_at),
    ]);
  }

  console.log(table.toString());
  console.log(
    chalk.dim(
      `\n  ${chalk.white(named.length)} course(s) found. ` +
        `Try ${chalk.white("canvas assignments <id>")} or ` +
        `${chalk.white("canvas list-announcements <id>")} for more detail.\n`
    )
  );
}

// ─── Command 2: assignments ───────────────────────────────────────────────────
// Endpoint: GET /api/v1/courses/:id/assignments
// If a course name is given, searches for matching courses and prompts the user
// to pick if multiple match. If no name is given, fetches assignments across
// all enrolled courses and displays them in a single table sorted by due date.

function prompt(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(question, (answer) => {
    rl.close();
    resolve(answer.trim());
  }));
}

function submittedCell(a) {
  const sub = a.submission;
  if (!sub || sub.workflow_state === "unsubmitted") return chalk.dim("No");
  if (sub.workflow_state === "graded") return chalk.green("Graded");
  if (sub.workflow_state === "submitted" || sub.submitted_at) return chalk.cyan("Yes");
  return chalk.dim("No");
}

async function fetchAssignmentsForCourse(course, opts) {
  const assignParams = new URLSearchParams({ per_page: 30, order_by: "due_at" });
  if (opts.bucket) assignParams.set("bucket", opts.bucket);
  const url = `${BASE_URL}/api/v1/courses/${course.id}/assignments?${assignParams}&include[]=submission`;
  const assignments = await fetchAll(url);
  return assignments.map((a) => ({ ...a, _courseName: course.name }));
}

async function cmdAssignments(courseName, opts) {
  validateConfig();

  // ── Step 1: fetch courses ──
  const params = new URLSearchParams({ per_page: 20 });
  if (courseName) params.set("search_term", courseName);
  const searchUrl = `${BASE_URL}/api/v1/courses?${params}&include[]=term`;

  const label = courseName ? `matching "${courseName}"` : "all courses";
  console.log(chalk.cyan.bold(`\n>>  Searching for ${label}...\n`));

  let courses;
  try {
    courses = await fetchAll(searchUrl);
  } catch (err) {
    handleError(err);
  }

  const named = courses.filter((c) => {
    if (!c.name?.trim()) return false;
    if (!courseName) return true;
    const term = courseName.toLowerCase();
    return (
      c.name?.toLowerCase().includes(term) ||
      c.course_code?.toLowerCase().includes(term)
    );
  });

  if (!named.length) {
    console.log(chalk.yellow(`  No courses found${courseName ? ` matching "${courseName}"` : ""}.\n`));
    return;
  }

  // ── Step 2: if course name given, disambiguate; otherwise use all ──
  let selectedCourses;
  if (courseName) {
    let course;
    if (named.length === 1) {
      course = named[0];
    } else {
      console.log(chalk.yellow(`  Found ${named.length} matching courses:\n`));
      named.forEach((c, i) => {
        console.log(
          chalk.white(`  ${i + 1}.`) + " " +
          chalk.white(c.name) +
          chalk.dim(` (${c.course_code ?? "-"})`)
        );
      });
      console.log();

      let choice;
      while (true) {
        const answer = await prompt(chalk.cyan(`  Enter a number (1-${named.length}): `));
        const n = parseInt(answer, 10);
        if (n >= 1 && n <= named.length) { choice = n - 1; break; }
        console.log(chalk.red(`  Please enter a number between 1 and ${named.length}.`));
      }
      course = named[choice];
    }
    selectedCourses = [course];
  } else {
    selectedCourses = named;
  }

  // ── Step 3: fetch assignments for selected course(s) ──
  console.log(chalk.cyan.bold(
    selectedCourses.length === 1
      ? `\n>>  Fetching assignments for "${selectedCourses[0].name}"...\n`
      : `\n>>  Fetching assignments across ${selectedCourses.length} courses...\n`
  ));

  const sixMonthsAgo = new Date();
  sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);

  let allAssignments = [];
  for (const course of selectedCourses) {
    try {
      const assignments = await fetchAssignmentsForCourse(course, opts);

      // In all-courses mode, skip courses where the oldest due date is over 6 months ago,
      // since a semester is at most ~5 months, meaning the course has ended.
      if (!courseName && assignments.length > 0) {
        const dated = assignments.filter((a) => a.due_at);
        if (dated.length > 0) {
          const oldest = new Date(Math.min(...dated.map((a) => new Date(a.due_at))));
          if (oldest < sixMonthsAgo) continue;
        }
      }

      allAssignments.push(...assignments);
    } catch (err) {
      handleError(err);
    }
  }

  if (!allAssignments.length) {
    console.log(chalk.yellow("  No assignments found.\n"));
    return;
  }

  // Sort all assignments by due date, nulls last
  allAssignments.sort((a, b) => {
    if (!a.due_at && !b.due_at) return 0;
    if (!a.due_at) return 1;
    if (!b.due_at) return -1;
    return new Date(a.due_at) - new Date(b.due_at);
  });

  // ── Step 4: render table ──
  const isMulti = selectedCourses.length > 1;
  const head = isMulti
    ? [chalk.bold("Course"), chalk.bold("Assignment Name"), chalk.bold("Points"), chalk.bold("Due Date"), chalk.bold("Submitted")]
    : [chalk.bold("Assignment Name"), chalk.bold("Points"), chalk.bold("Due Date"), chalk.bold("Submitted")];
  const colWidths = isMulti ? [22, 30, 9, 16, 12] : [44, 9, 16, 12];

  const table = new Table({ head, colWidths, style: { head: [], border: ["grey"] }, wordWrap: true });

  allAssignments.forEach((a) => {
    const row = [
      chalk.white(truncate(a.name, isMulti ? 26 : 40)),
      a.points_possible != null ? chalk.yellow(String(a.points_possible)) : chalk.dim("-"),
      formatDate(a.due_at),
      submittedCell(a),
    ];
    if (isMulti) row.unshift(chalk.cyan(truncate(a._courseName, 18)));
    table.push(row);
  });

  console.log(table.toString());
  console.log(chalk.dim(
    isMulti
      ? `\n  ${chalk.white(allAssignments.length)} assignment(s) across ${chalk.white(selectedCourses.length)} course(s).\n`
      : `\n  ${chalk.white(allAssignments.length)} assignment(s) listed.\n`
  ));
}

// ─── CLI setup ────────────────────────────────────────────────────────────────

program
  .name("canvas")
  .description(
    chalk.cyan("Canvas Course Search") +
      " - search courses and list assignments\n\n" +
      chalk.dim(
        "  Required env vars:\n" +
          "    CANVAS_BASE_URL   e.g. https://your-school.instructure.com\n" +
          "    CANVAS_TOKEN      your Canvas personal access token\n\n" +
          "  API endpoints used:\n" +
          "    GET /api/v1/courses                      -> canvas search\n" +
          "    GET /api/v1/courses/:id/assignments      -> canvas assignments"
      )
  )
  .version("1.0.0");

program
  .command("search [keyword]")
  .description("Search for courses by keyword, or list all courses if omitted")
  .action(cmdSearch);

program
  .command("assignments [courseName]")
  .description("List assignments by course name, or across all courses if omitted")
  .option(
    "-b, --bucket <bucket>",
    "Filter: past | overdue | undated | ungraded | unsubmitted | upcoming | future"
  )
  .action(cmdAssignments);

program.parse();