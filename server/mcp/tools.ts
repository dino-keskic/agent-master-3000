/**
 * What the agent sees in its tool list.
 *
 * Descriptions are the whole interface: the agent decides whether to call
 * these from the text alone, so they say when to use the tool, not what it
 * does internally. `server/mcp/boardMcp.ts` serves them.
 */

import { isManagerTask } from '../../shared/manager/identity.js';

export const BOARD_MCP_NAME = 'agent-master-3000';

/**
 * Separate server name for the manager's board tools. OpenCode scopes dynamic
 * ACP MCP servers per working directory keyed by name, so sharing one name
 * between the manager and tasks in the same folder causes a task's session load
 * to close the manager's live MCP pipe and overwrite its tool catalog.
 */
export const BOARD_MANAGER_MCP_NAME = 'agent-master-3000-manager';

export function boardMcpName(taskId: string): string {
  return isManagerTask(taskId) ? BOARD_MANAGER_MCP_NAME : BOARD_MCP_NAME;
}

const CHANGELOG_TOOLS = [
  {
    name: 'list_changelog_comments',
    description:
      "List every local changelog comment on this task's changes, with its id, location and thread. "
      + 'These are board review notes, not GitHub comments. One call returns all of them — do not call this per comment.',
    inputSchema: {
      type: 'object',
      properties: {
        status: {
          type: 'string',
          enum: ['open', 'resolved', 'all'],
          description: 'Which comments to return. Defaults to open.'
        }
      }
    }
  },
  {
    name: 'respond_to_changelog_comments',
    description:
      'Reply to and/or resolve changelog comments, so the user sees your response on the Changes tab. '
      + 'Takes a list: pass every comment you handled this turn in ONE call — one entry per comment, '
      + 'each with a reply, a status, or both. Do not call this once per comment.',
    inputSchema: {
      type: 'object',
      properties: {
        responses: {
          type: 'array',
          minItems: 1,
          description: 'One entry per comment you are responding to.',
          items: {
            type: 'object',
            properties: {
              commentId: {
                type: 'string',
                description: 'The comment id from list_changelog_comments or the attached prompt.'
              },
              reply: { type: 'string', description: 'What to tell the user about this comment.' },
              status: {
                type: 'string',
                enum: ['resolved', 'open'],
                description:
                  "'resolved' closes the thread once the change is done; 'open' reopens one that was resolved too early. "
                  + 'Omit to leave the thread as it is.'
              }
            },
            required: ['commentId']
          }
        }
      },
      required: ['responses']
    }
  }
] as const;

const LINK_TOOLS = [
  {
    name: 'list_task_links',
    description:
      'List the links on this task — the Jira ticket it implements, the PR it produced, design docs, '
      + 'CI runs. Read this before asking the user for a ticket or PR: if the task is about one, it is here.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'save_task_links',
    description:
      'Put a link on this task so it shows up on the card — the PR you opened, the ticket you found, '
      + 'the doc the work follows. Takes a list: pass every link in ONE call rather than one call each. '
      + 'Links are identified by URL, so saving one that is already there edits it instead of duplicating it. '
      + 'Only save pages the task is *about*; a URL you merely read while working does not belong here.',
    inputSchema: {
      type: 'object',
      properties: {
        links: {
          type: 'array',
          minItems: 1,
          description: 'One entry per link.',
          items: {
            type: 'object',
            properties: {
              url: { type: 'string', description: 'Absolute http(s) URL.' },
              title: {
                type: 'string',
                description: 'What it is, in a few words. Defaults to the ticket/PR reference.'
              },
              note: { type: 'string', description: 'Optional: why this link is on the task.' }
            },
            required: ['url']
          }
        }
      },
      required: ['links']
    }
  },
  {
    name: 'remove_task_link',
    description: 'Take a link off this task. Use the id from list_task_links.',
    inputSchema: {
      type: 'object',
      properties: { linkId: { type: 'string', description: 'The link id from list_task_links.' } },
      required: ['linkId']
    }
  }
] as const;

const WORKSPACE_TOOLS = [
  {
    name: 'list_workspaces',
    description:
      'Where this task can run: every project folder the board knows, the git worktrees of each, '
      + "and which folder each of this task's sessions is working in now. "
      + 'Read this before move_session — it is where the project ids and checkout paths come from.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'move_session',
    description:
      'Move a session to another project or git worktree, so its next turn runs there. '
      + 'Use it when the work belongs somewhere else — a sibling repo, or its own branch checkout '
      + 'instead of the shared one. Defaults to the session you are talking through, which keeps '
      + 'running in the folder it started in: on its next turn it continues in a new session filed '
      + 'under the new folder, carrying the whole conversation over. '
      + 'Pass no project and no folder to send the session back to wherever its task lives.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: {
          type: 'string',
          description: 'A project id from list_workspaces. Omit to keep whichever project the folder belongs to.'
        },
        cwd: {
          type: 'string',
          description:
            'An existing checkout path from list_workspaces. Omit to land in the project root, '
            + 'or in the checkout of it the session is already in.'
        },
        newWorktree: {
          type: 'string',
          description:
            'Cut a fresh git worktree with this name and move into it, instead of using `cwd`. '
            + 'A branch is made for it. Use when the work needs its own checkout.'
        },
        sessionId: {
          type: 'string',
          description: 'A session id from list_workspaces. Omit to move the session you are running in.'
        }
      }
    }
  }
] as const;

/** Spatial holograms/panels rendered inside the user's Meta Quest VR workspace. */
export const VR_VISUAL_TOOLS = [
  {
    name: 'present_visual',
    description:
      'Spawn or update an interactive 3D visual or spatial panel inside the user\'s Meta Quest VR workspace '
      + 'while you talk or work. Use `graph` for architecture/dependency/flow diagrams (rendered as a 3D node-link '
      + 'hologram), `code` for highlighted source or diffs, `chart` for 3D bar charts, `checklist` for live progress '
      + 'steps, or `card` for concise summaries and metrics. Pass the same `id` to update a visual in place.',
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'Optional stable id so subsequent calls update this visual in place.'
        },
        kind: {
          type: 'string',
          enum: ['graph', 'code', 'chart', 'checklist', 'card'],
          description: 'Which 3D visualizer renders this item.'
        },
        title: { type: 'string', description: 'Short display title shown above the visual.' },
        summary: { type: 'string', description: 'Optional one-line caption or takeaway.' },
        slot: {
          type: 'string',
          enum: ['center', 'left', 'right', 'float'],
          description: 'Optional placement hint around the user in VR.'
        },
        graph: {
          type: 'object',
          description: 'For kind="graph": 3D node-link diagram.',
          properties: {
            nodes: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  label: { type: 'string' },
                  group: { type: 'string' },
                  status: { type: 'string', enum: ['idle', 'running', 'done', 'warn', 'error'] },
                  detail: { type: 'string' }
                },
                required: ['id', 'label']
              }
            },
            edges: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  from: { type: 'string' },
                  to: { type: 'string' },
                  label: { type: 'string' }
                },
                required: ['from', 'to']
              }
            }
          },
          required: ['nodes']
        },
        code: {
          type: 'object',
          description: 'For kind="code": pass `content` (raw code or unified diff) or structured `lines`.',
          properties: {
            language: { type: 'string' },
            filePath: { type: 'string' },
            content: { type: 'string' },
            lines: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  kind: { type: 'string', enum: ['ctx', 'add', 'del'] },
                  text: { type: 'string' },
                  lineNumber: { type: 'number' }
                },
                required: ['text']
              }
            }
          }
        },
        chart: {
          type: 'object',
          description: 'For kind="chart": 3D bar chart series.',
          properties: {
            series: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  label: { type: 'string' },
                  value: { type: 'number' },
                  max: { type: 'number' },
                  unit: { type: 'string' },
                  color: { type: 'string' }
                },
                required: ['label', 'value']
              }
            }
          },
          required: ['series']
        },
        checklist: {
          type: 'object',
          description: 'For kind="checklist": interactive step tracker.',
          properties: {
            items: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  label: { type: 'string' },
                  status: { type: 'string', enum: ['pending', 'in_progress', 'done', 'failed'] },
                  detail: { type: 'string' }
                },
                required: ['label']
              }
            }
          },
          required: ['items']
        },
        card: {
          type: 'object',
          description: 'For kind="card": briefing or metric summary.',
          properties: {
            subtitle: { type: 'string' },
            body: { type: 'string' },
            metrics: {
              type: 'array',
              items: {
                type: 'object',
                properties: { label: { type: 'string' }, value: { type: 'string' } },
                required: ['label', 'value']
              }
            },
            highlights: { type: 'array', items: { type: 'string' } }
          }
        }
      },
      required: ['kind', 'title']
    }
  },
  {
    name: 'dismiss_visual',
    description: 'Dismiss one spatial VR visual by `id`, or pass `all: true` to clear the VR visual stage.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'The visual id returned by present_visual.' },
        all: { type: 'boolean', description: 'Set true to clear every visual from the stage.' }
      }
    }
  }
] as const;

/** Only the manager's sessions get these: they reach every task, not just their own. */
export const MANAGER_TOOLS = [
  {
    name: 'board_overview',
    description:
      'Where every task on the board stands, most urgent first: what is blocked on the user (with the question '
      + 'and its options), what failed, what is running, what is idle — each with its last request and reply. '
      + 'Call this first whenever you are asked for a status, and again before saying anything changed.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'task_detail',
    description:
      "One task's original request and its recent conversation — the prompts, replies and errors, without the "
      + 'tool calls. Use it when the overview line is not enough to tell what a task needs.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: 'The task id from board_overview, e.g. TASK-12.' },
        turns: { type: 'number', description: 'How many recent messages to return. Defaults to 8.' }
      },
      required: ['taskId']
    }
  },
  {
    name: 'prompt_task',
    description:
      "Send a message to a task's agent, as if the user typed it in that task: it continues the conversation, "
      + 'or is queued if a turn is running. Only after the user asked for it or agreed to your suggestion. '
      + 'Use `answer_question` (not `prompt_task`) for a task blocked on a question; permissions still wait for the user.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: 'The task id from board_overview.' },
        prompt: { type: 'string', description: 'The message, written to the agent doing the task.' }
      },
      required: ['taskId', 'prompt']
    }
  },
  {
    name: 'answer_question',
    description:
      "Submit the user's answer directly to a task that is blocked on a question (`elicitation`). "
      + 'Check the question fields in `board_overview` or `task_detail`, confirm or collect the user\'s answer, '
      + 'and call this tool to unblock and resume the task immediately.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: 'The task id from board_overview.' },
        action: {
          type: 'string',
          enum: ['accept', 'decline', 'cancel'],
          description: 'How to respond to the question. Defaults to accept.'
        },
        answers: {
          type: 'object',
          description: 'Field name -> answer value(s) matching the question schema when action is accept.',
          properties: {},
          additionalProperties: true
        }
      },
      required: ['taskId']
    }
  },
  {
    name: 'board_options',
    description:
      'List every configured project (with id, path, and git worktrees), every board column (with id, title, '
      + 'and whether tasks auto-start there), and the board defaults. Call this before `create_task` or `move_task` '
      + 'whenever you are unsure which project, worktree, or column name to pass.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'create_task',
    description:
      'Create a new task card on the board and optionally start its coding agent right away. '
      + 'Use this whenever the user asks to create, spin up, queue, or kick off a new task. '
      + 'Pass `project` (name, id, or path from `board_options`) when targeting a specific repo, '
      + '`newWorktree` when the work needs an isolated git worktree/branch, and `start: true` to run it immediately.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: {
          type: 'string',
          description: 'Full task instructions for the coding agent.'
        },
        title: {
          type: 'string',
          description: 'Short display title for the card. Derived automatically from `prompt` if omitted.'
        },
        project: {
          type: 'string',
          description: 'Project name, id, or folder path from `board_options`. Defaults to the selected project.'
        },
        projectId: {
          type: 'string',
          description: 'Alias for `project`.'
        },
        column: {
          type: 'string',
          description: 'Target column title or id from `board_options`. Defaults to the first column.'
        },
        columnId: {
          type: 'string',
          description: 'Alias for `column`.'
        },
        cwd: {
          type: 'string',
          description: 'Explicit folder or existing git worktree path. Defaults to the chosen project folder.'
        },
        newWorktree: {
          anyOf: [{ type: 'boolean' }, { type: 'string' }],
          description:
            'Pass `true` to cut a fresh git worktree named from the task title/prompt, or pass a worktree/branch name.'
        },
        start: {
          type: 'boolean',
          description:
            'True to dispatch the coding agent immediately, false to leave the card idle. Omit to follow the column setting.'
        },
        model: { type: 'string', description: 'Optional model id override for this task.' },
        agent: { type: 'string', description: 'Optional agent override for this task.' },
        thinkingLevel: { type: 'string', description: 'Optional thinking effort level override.' },
        permissionMode: {
          type: 'string',
          enum: ['auto', 'review-writes', 'manual'],
          description: 'Optional permission mode override for this task.'
        }
      },
      required: ['prompt']
    }
  },
  {
    name: 'start_task',
    description:
      'Start an idle task on the board right now (`POST /run`), optionally giving it an initial or overriding prompt.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: 'The task id from board_overview or create_task.' },
        prompt: { type: 'string', description: 'Optional prompt override when starting the task.' }
      },
      required: ['taskId']
    }
  },
  {
    name: 'move_task',
    description:
      'Move an existing task to another column on the board (for example Backlog -> In Progress), running any '
      + 'column auto-run or compaction configured on arrival.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: 'The task id from board_overview.' },
        column: { type: 'string', description: 'Target column title or id from `board_options`.' },
        columnId: { type: 'string', description: 'Alias for `column`.' }
      },
      required: ['taskId']
    }
  },
  ...VR_VISUAL_TOOLS
] as const;

/** Everything the board attaches to a task's session, in the order it is listed. */
export const BOARD_MCP_TOOLS = [...CHANGELOG_TOOLS, ...LINK_TOOLS, ...WORKSPACE_TOOLS, ...VR_VISUAL_TOOLS];

/**
 * The tool list one session is offered. The manager has no changes, links or
 * workspace of its own worth managing, so it gets the board tools instead.
 */
export function toolsFor(taskId: string): readonly { name: string }[] {
  return isManagerTask(taskId) ? MANAGER_TOOLS : BOARD_MCP_TOOLS;
}

/** Older tool names, still accepted so a remembered call is not a dead end. */
export const LEGACY_TOOL_STATUS: Record<string, 'resolved' | 'open' | undefined> = {
  reply_to_changelog_comment: undefined,
  resolve_changelog_comment: 'resolved',
  reopen_changelog_comment: 'open'
};
