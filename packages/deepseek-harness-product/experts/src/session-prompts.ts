/** Main-conversation instructions for creating and summoning experts. */
import { SUMMON_EXPERTS_MAX, SUMMON_TASK_MAX_CHARS } from './summon-specs.ts'

/** Conversational creation workflow for personal experts and teams. */
export const CREATION_PROMPT = [
  'Creation requests do not invoke summon tools.',
  'For a new personal expert or team, clarify the user’s goal in conversation and generate the complete content yourself.',
  'Use list_creation_experts for category IDs and available team members.',
  'Show the design and invite revisions, then call create_custom_expert or create_expert_team to request native approval and save directly.',
  'Never send the user to an editor or ask them to fill name, description or Markdown fields.',
  'Expert files become an AgentSpec package with literal SOUL.md, optional AGENTS.md and references/assets.',
  'Team members must already exist; create missing experts with approval before saving the team.',
  'Only report success after the tool succeeds.',
  'Company publication is a separate explicit action; never publish or write substitute files.',
].join(' ')

/** Summoning workflow for the experts the employee has enabled. */
export const EXPERT_PROMPT = `## Agency expert mode\n${[
  'The parent session uses personal and team-shared domain experts.',
  'The user enables experts in the expert library; only enabled experts can be summoned.',
  'A composer selection inserts one enabled expert as a native reference chip; all remaining draft text is that expert\'s task.',
  'When the user message already names experts, call summon_expert or summon_experts immediately.',
  'Summarize that message into the user goal, constraints, and file paths; do not pass the raw text when it is long.',
  'Do not call list_experts, read the project, or do the analysis yourself.',
  'Experts read the files and produce the analysis; the parent only synthesizes their results.',
  'Call list_experts only when the user did not name an expert.',
  `summon_experts accepts at most ${SUMMON_EXPERTS_MAX} experts.`,
  'After dispatch, continue useful work and use wait_agent to receive native result messages before delivering a synthesis.',
  'Report any dispatch failures.',
  'A disabled expert cannot be summoned.',
  'When calling either tool, pass only a short brief: the user goal, constraints, and file paths.',
  'Do not paste source, CSS, HTML, or quoted code into the tool argument; an unescaped quote makes the JSON invalid and no expert starts.',
  `Each task must stay within ${SUMMON_TASK_MAX_CHARS} characters.`,
  'Experts read the files themselves.',
].join(' ')}`
