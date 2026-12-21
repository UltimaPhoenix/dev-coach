// The registry: every operation devcoach offers an agent, in one table. A transport offers
// them by walking it — the MCP server registers one tool per entry (src/mcp/server.ts) — and
// the coaching skill names them in assets/SKILL.md. The names are a contract with the skill,
// the hook cues and the plugin commands; the order is the order a client lists them in.
import type { Operation } from "../operation";
import { createApp } from "./app";
import { exportBackup, restoreBackup } from "./backup";
import {
  addCourseStep,
  createCourse,
  getCourses,
  saveCourseDocument,
  updateCourseProgress,
} from "./courses";
import { openUi, stopUi } from "./dashboard";
import { getDiagnostics } from "./diagnostics";
import { addGroup, addTopic, removeGroup, removeTopic, updateKnowledge } from "./knowledge";
import {
  deleteLesson,
  getLessons,
  logLesson,
  skipLesson,
  starLesson,
  submitFeedback,
} from "./lessons";
import { completeOnboarding, previewDeepScan } from "./onboarding";
import { getBriefing, getOnboarding, getProfile, getStats } from "./reads";
import { getSettings, updateSettings } from "./settings";
import { importCourse, importLesson, shareCourse, shareLesson } from "./sharing";
import { getSkill } from "./skill";

export const OPERATIONS: readonly Operation[] = [
  logLesson,
  updateKnowledge,
  getLessons,
  starLesson,
  deleteLesson,
  submitFeedback,
  skipLesson,
  addTopic,
  removeTopic,
  addGroup,
  removeGroup,
  updateSettings,
  openUi,
  stopUi,
  completeOnboarding,
  previewDeepScan,
  getBriefing,
  getOnboarding,
  getProfile,
  shareLesson,
  importLesson,
  createCourse,
  saveCourseDocument,
  addCourseStep,
  updateCourseProgress,
  getCourses,
  shareCourse,
  importCourse,
  getSettings,
  getStats,
  getDiagnostics,
  createApp,
  getSkill,
  exportBackup,
  restoreBackup,
];

export function findOperation(name: string): Operation | null {
  return OPERATIONS.find((operation) => operation.name === name) ?? null;
}
