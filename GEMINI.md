# HTUNG Workspace Rules & Workflow

This workspace strictly adheres to the **HTUNG Workflow Protocol**.
See the detailed skill specifications at: [.agents/skills/htung-workflow-protocol/SKILL.md](./.agents/skills/htung-workflow-protocol/SKILL.md)

## Summary of Core Workflow:
1. **Idea Intake:** Listen and absorb the user's idea.
2. **Analysis & 3 Variations:** Explain the execution structure and always propose 3 optimized variations.
3. **2D Preview First:** Build an interactive 2D preview (HTML artifact) for the user to test before touching project code.
4. **Approval Gate:** DO NOT modify production code until the user explicitly approves.
5. **Continuous Execution:** Once approved, execute continuously to completion without interrupting with trivial questions.
6. **Bugfix Logging:** Document what was fixed, why, and how.
7. **Pre-Release Trial & Packaging:** Provide a trial run; once confirmed ("oke"), package the app into a release `.exe` file.
