# Build your first Foundry prompt agent

Welcome, **{{student.displayName}}**! In this lab you will create a *prompt agent* in Microsoft Foundry, give it instructions and test it in the playground.

The virtual machine on the left is yours for the duration of the lab. Click inside it to give it keyboard focus.

> **Tip:** Grey boxes with a **Type** button send the text straight into the VM, so you don't have to copy and paste.

---

## Try a command in your VM

1. Click inside the desktop on the left.
2. Open **Terminal** on Linux (from the Applications menu), or **PowerShell** on Windows.
3. With the terminal focused, select **Type**, then press **Enter**:

```type
whoami
```

You should see the VM's local account name. This is separate from the lab account you will use to sign in to Foundry.

---

## Step 1: Sign in to Microsoft Foundry

1. In the VM, open **Microsoft Edge** on Windows or **Google Chrome** on Linux (or double-click the **Microsoft Foundry** shortcut on the desktop).
2. Go to the Foundry portal:

```type
https://ai.azure.com
```

3. Sign in with your lab account:

```type
{{student.entra.upn}}
```

4. {{student.entra.signInHelp}}

---

## Step 2: Open your project

1. In the Foundry portal, open the project selector.
2. Select your project: **{{student.foundry.project}}**.
3. Confirm that the model deployment **{{student.foundry.model}}** is listed under **Models + endpoints**.

You have the **Foundry User** role on this project only, which is enough to build and run agents.

---

## Step 3: Create a prompt agent

1. In the left menu, select **Agents**, then **New agent**.
2. Name the agent:

```type
contoso-travel-agent
```

3. Choose the model deployment **{{student.foundry.model}}**.
4. Paste these instructions:

```type
You are the Contoso Travel assistant. Help Contoso employees plan business trips. Be concise, always mention the Contoso travel policy limit of 250 USD per night for hotels, and ask clarifying questions when dates or destinations are missing.
```

5. Select **Save**.

```check
agent-exists
```

---

## Step 4: Test your agent

1. Open the agent's **Playground**.
2. Ask:

```type
I need to travel to Seattle next week for 3 nights. What should I book?
```

3. Verify that the answer mentions the hotel limit from your instructions.

```check
agent-instructions
```

---

## Done 🎉

You built and tested a Foundry prompt agent. Optional challenges:

- Add a **knowledge** source (upload a PDF with a travel policy).
- Add the **Code Interpreter** tool and ask for a cost table.

When you are finished, select **Sign out** at the top right. The VM shuts down automatically at the end of the day.
