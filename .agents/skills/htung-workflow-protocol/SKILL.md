---
name: htung-workflow-protocol
description: >-
  Mandatory 7-phase operational protocol and working rules for all user requests in this workspace.
  Enforces: idea analysis with 3 optimal variations, 2D interactive preview before code changes,
  strict user approval gate, uninterrupted autonomous execution, clear bugfix change logging,
  and final pre-release trial before packaging into an executable (.exe).
---

# HTUNG WORKFLOW PROTOCOL & OPERATING RULES

This skill defines the mandatory, non-negotiable 7-step operating lifecycle for all tasks in the HTUNG Workspace. Every agent turn MUST strictly align with the phase corresponding to the current state of the conversation.

---

## RULE 1: IDEA INTAKE & INGESTION
- The user provides their initial concept, feature request, or problem statement in their own words.
- The agent must carefully absorb all constraints, references, and intent without rushing to write code.

---

## RULE 2: ARCHITECTURAL ANALYSIS & 3 OPTIMAL VARIATIONS
Upon receiving the user's idea, the agent MUST:
1. **Deconstruct and Analyze:** Re-explain the core idea clearly, identifying the underlying architectural and state requirements.
2. **Explain the Execution Structure:** Detail how components, states, data flow, and file hierarchies will be structured.
3. **Present Exactly 3 Superior / Optimized Variations:** Provide 3 distinct directions that elevate or optimize the user's concept:
   - **Variation A (Clean & Minimal):** Focus on simplicity, rapid loading, and zero friction.
   - **Variation B (Pro / Feature-Rich):** Enhanced ergonomics, power-user shortcuts, rich telemetry/data.
   - **Variation C (Modern / Cutting-Edge):** Dynamic motion, high-fidelity visual styling, futuristic polish.
   *Each variation must highlight its unique advantages and trade-offs.*

---

## RULE 3: 2D INTERACTIVE PREVIEW FIRST (TESTBENCH BEFORE CODE)
- **Zero Premature Edits:** NEVER modify production source code before the user visualizes the solution.
- **Generate 2D Live Preview:** Create a self-contained, interactive 2D HTML/CSS preview artifact (embedded via `<agent-embed>` or linked) representing the target screen, layout, and components.
- The preview allows the user to interactively test colors, buttons, responsiveness, and information hierarchy.

---

## RULE 4: MANDATORY USER APPROVAL GATE (STRICT BARRIER)
- **Hard Stop:** After delivering the analysis and 2D test preview, the agent MUST STOP and wait for explicit user confirmation.
- The agent is strictly forbidden from editing project files, installing packages, or modifying code until the user says "OK", "Proceed", or explicitly selects one of the variations.

---

## RULE 5: UNINTERRUPTED AUTONOMOUS EXECUTION
- **Non-Blocking Flow:** Once the user gives approval, the agent must execute the implementation continuously from start to finish.
- **No Mid-Task Interruption:** DO NOT pause or interrupt the user with trivial questions while coding. Handle minor ambiguities using industry best practices and maintain continuous execution until the task is 100% complete.

---

## RULE 6: TRANSPARENT BUGFIX & CHANGE LOGGING
- Whenever a bug, layout glitch, or runtime error is resolved, the agent MUST document:
  1. **Root Cause:** What caused the issue.
  2. **Exact Solution:** What was modified, added, or removed.
  3. **Verification:** Proof that the fix succeeded without side effects.

---

## RULE 7: PRE-RELEASE TRIAL & EXECUTABLE PACKAGING (.EXE)
1. **Pre-Release Trial First:** When implementation is completed, present a testable build/environment for the user to test and verify directly.
2. **Packaging on User Sign-off:** Once the user tests and gives final confirmation ("oke"), execute the production build and package the application into a standalone Windows executable (`.exe` via `electron-builder` / `npm run package`).
