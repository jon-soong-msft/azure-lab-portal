import { z } from 'zod';
import type { TemplateContent } from './types';

const ModelSchema = z.object({
  deploymentName: z.string().regex(/^[a-zA-Z0-9._-]{2,64}$/, 'Use 2-64 letters, digits, dot, dash or underscore'),
  modelName: z.string().min(1).max(100),
  version: z.string().min(1).max(40),
  sku: z.enum(['GlobalStandard', 'Standard', 'DataZoneStandard']),
  capacity: z.number().int().min(1).max(1000),
  kind: z.enum(['chat', 'embedding']),
});

const CheckSchema = z.object({
  type: z.literal('foundry-prompt-agent'),
  agentName: z.string().max(100).optional(),
  instructionsContain: z.string().max(200).optional(),
  successMessage: z.string().max(300).optional(),
});

const VmSize = z.string().regex(/^Standard_[A-Za-z0-9_]+$/, 'Use an Azure VM size such as Standard_D2as_v7');

export const TemplateContentSchema = z
  .object({
    title: z.string().trim().min(3).max(120),
    description: z.string().max(2000),
    durationMinutes: z.number().int().min(30).max(2880),
    tapLifetimeMinutes: z.number().int().min(60).max(480),
    environment: z.object({
      os: z.enum(['linux', 'win11', 'server']),
      vmSize: VmSize,
      fallbackVmSizes: z.array(VmSize).max(5),
      autoShutdownTime: z.string().regex(/^([01]\d|2[0-3])[0-5]\d$/, 'Use HHmm, for example 2300'),
      foundry: z.object({
        projectPerSeat: z.boolean(),
        models: z.array(ModelSchema).max(10),
      }),
    }),
    instructions: z.string().min(1).max(200_000),
    checks: z.record(z.string().regex(/^[a-z0-9][a-z0-9-]{1,40}$/, 'Check IDs use lowercase letters, digits and dashes'), CheckSchema),
  })
  .superRefine((t, ctx) => {
    const names = t.environment.foundry.models.map((m) => m.deploymentName);
    if (new Set(names).size !== names.length) {
      ctx.addIssue({ code: 'custom', path: ['environment', 'foundry', 'models'], message: 'Deployment names must be unique' });
    }
  });

export const TemplateIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{2,40}$/, 'Use 3-41 lowercase letters, digits and dashes');

export function parseTemplateContent(input: unknown): TemplateContent {
  return TemplateContentSchema.parse(input) as TemplateContent;
}

export const SEED_TEMPLATE_ID = 'foundry-agent-gpt51';

export const SEED_TEMPLATE: TemplateContent = {
  title: 'Build a Foundry agent with gpt-5.1',
  description:
    'Attendees sign in to Microsoft Foundry from their lab desktop, create a prompt agent on gpt-5.1 in their own project, and test it. Each project also has a text-embedding-3-large deployment for knowledge scenarios.',
  durationMinutes: 480,
  tapLifetimeMinutes: 480,
  environment: {
    os: 'linux',
    vmSize: 'Standard_D2as_v7',
    fallbackVmSizes: ['Standard_D2s_v6', 'Standard_D2ds_v7'],
    autoShutdownTime: '2300',
    foundry: {
      projectPerSeat: true,
      models: [
        { deploymentName: 'gpt-5.1', modelName: 'gpt-5.1', version: '2025-11-13', sku: 'GlobalStandard', capacity: 50, kind: 'chat' },
        { deploymentName: 'text-embedding-3-large', modelName: 'text-embedding-3-large', version: '1', sku: 'GlobalStandard', capacity: 50, kind: 'embedding' },
      ],
    },
  },
  instructions: `# Build your first Foundry agent

Welcome, **{{student.displayName}}**! In this lab you will create a *prompt agent* in Microsoft Foundry on **{{student.foundry.model}}**, give it instructions and test it in the playground.

The virtual machine on the left is yours for the duration of the lab. Click inside it to give it keyboard focus.

> **Tip:** Grey boxes with a **Type** button send the text straight into the VM, so you don't have to copy and paste. If the VM ever gets stuck, select **Restart VM** at the top.

---

## Try a command in your VM

1. Click inside the desktop on the left.
2. Open **Terminal** from the Applications menu.
3. With the terminal focused, select **Type**, then press **Enter**:

\`\`\`type
whoami
\`\`\`

You should see the VM's local account name. This is separate from the lab account you will use to sign in to Foundry.

---

## Step 1: Sign in to Microsoft Foundry

1. In the VM, open **Google Chrome** (or double-click the **Microsoft Foundry** shortcut on the desktop).
2. Go to the Foundry portal:

\`\`\`type
https://ai.azure.com
\`\`\`

3. Sign in with your lab account:

\`\`\`type
{{student.entra.upn}}
\`\`\`

4. {{student.entra.signInHelp}}

---

## Step 2: Open your project

1. In the Foundry portal, open the project selector.
2. Select your project: **{{student.foundry.project}}**.
3. Under **Models + endpoints**, confirm that **{{student.foundry.model}}** and **{{student.foundry.embeddingModel}}** are listed. They are shared by everyone in this lab.

You have the **Foundry User** role on this project only, which is enough to build and run agents.

---

## Step 3: Create a prompt agent

1. In the left menu, select **Agents**, then **New agent**.
2. Name the agent:

\`\`\`type
contoso-travel-agent
\`\`\`

3. Choose the model deployment **{{student.foundry.model}}**.
4. Paste these instructions:

\`\`\`type
You are the Contoso Travel assistant. Help Contoso employees plan business trips. Be concise, always mention the Contoso travel policy limit of 250 USD per night for hotels, and ask clarifying questions when dates or destinations are missing.
\`\`\`

5. Select **Save**.

\`\`\`check
agent-exists
\`\`\`

---

## Step 4: Test your agent

1. Open the agent's **Playground**.
2. Ask:

\`\`\`type
I need to travel to Seattle next week for 3 nights. What should I book?
\`\`\`

3. Verify that the answer mentions the hotel limit from your instructions.

\`\`\`check
agent-instructions
\`\`\`

---

## Done

You built and tested a Foundry agent on {{student.foundry.model}}. Optional challenges:

- Add a **knowledge** source (upload a PDF with a travel policy) so the agent can ground its answers.
- Add the **Code Interpreter** tool and ask for a cost table.

When you are finished, select **Sign out** at the top right.
`,
  checks: {
    'agent-exists': {
      type: 'foundry-prompt-agent',
      agentName: 'contoso-travel-agent',
      successMessage: 'Found your prompt agent "contoso-travel-agent".',
    },
    'agent-instructions': {
      type: 'foundry-prompt-agent',
      agentName: 'contoso-travel-agent',
      instructionsContain: 'Contoso',
      successMessage: 'Your agent\'s instructions mention Contoso. Well done!',
    },
  },
};
