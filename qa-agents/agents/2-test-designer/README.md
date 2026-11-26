# 2. Test Designer

Designs the test cases: picks a technique for each requirement (equivalence partitioning,
boundary values, decision tables, state transitions, pairwise, error guessing) and says why,
tests deeper where risk is higher, and quotes every expected result word for word from the
requirements.

**Model:** Sonnet, medium effort · **Instructions:** `.claude/agents/test-designer.md`

| File | What it is |
|---|---|
| `test-plan.schema.json` | The contract: what `test-plan.json` must contain |

It has no tools of its own and cannot read the project's code, so nothing but the
requirements can shape an expected result.

**Reads:** `runs/<run>/1-requirements/`
**Writes:** `runs/<run>/2-design/` (`test-plan.json`, `test-plan.md` checklist)
