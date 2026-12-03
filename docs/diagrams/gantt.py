# Renders Figure 4 (Gantt chart) to gantt.png:  python docs/diagrams/gantt.py
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

weeks = ["Prefinal W1", "Prefinal W2", "Prefinal W3", "Final W1", "Final W2", "Final W3"]
# (task, owner, start week index, length in weeks, milestone label or None)
tasks = [
    ("Scenario, problem, scope, requirements (parts 1-7)", "Sabueto", 0, 1, "Parts 1-7 + repo"),
    ("OpenAPI drafts, event catalogue, data model", "Mendoza, Manlapas", 1, 1, None),
    ("Proof of concept (AAWS -> SORS in Docker)", "Mendoza Jr.", 1, 1, "PoC runs"),
    ("C4, UML deployment, ADRs", "Sabueto", 1, 2, None),
    ("Proposal presentation", "All", 2, 1, "Proposal verdict"),
    ("Apply proposal revisions", "Sabueto", 3, 1, None),
    ("REST flows and gateway", "Mendoza Jr.", 3, 1, None),
    ("Broker flows, outbox, consumers", "Mendoza Jr.", 3, 1, "All flows end to end"),
    ("Canonical schemas, ETL, JWT, RBAC, rate limits", "Manlapas", 3, 2, None),
    ("Retries, DLQ, health checks", "Mendoza, Manlapas", 4, 1, None),
    ("Contract, integration, load, failure tests", "Red", 4, 1, "Progress-check demo"),
    ("As-built diagrams and ADRs", "Sabueto", 4, 1, None),
    ("Final document, deployment and user guides", "Red", 4, 2, None),
    ("Backup video, v1.0 tag, rehearsal", "Red, Sabueto", 5, 1, None),
    ("Panel defense, turnover, peer evaluation", "All", 5, 1, "Defense"),
]
colors = {"Sabueto": "#1f5fa8", "Mendoza Jr.": "#2e8b57", "Mendoza": "#2e8b57", "Manlapas": "#b8860b", "Red": "#a0522d"}
fig, ax = plt.subplots(figsize=(11, 6.2))
for i, (name, owner, start, length, ms) in enumerate(tasks):
    y = len(tasks) - 1 - i
    c = colors.get(owner.split(",")[0], "#666666")
    ax.barh(y, length - 0.1, left=start + 0.05, color=c, alpha=0.85, height=0.6)
    ax.text(start + 0.1, y, owner, va="center", ha="left", color="white", fontsize=7.5, fontweight="bold")
    if ms:
        ax.plot(start + length - 0.05, y, marker="D", color="black", markersize=6)
        ax.text(start + length + 0.02, y, ms, va="center", fontsize=8)
ax.set_yticks(range(len(tasks)))
ax.set_yticklabels([t[0] for t in reversed(tasks)], fontsize=8.5)
ax.set_xticks([i + 0.5 for i in range(len(weeks))])
ax.set_xticklabels(weeks, fontsize=9)
ax.set_xlim(0, 7.2)
for x in range(7):
    ax.axvline(x, color="#dddddd", linewidth=0.8, zorder=0)
ax.axvline(3, color="#888888", linewidth=1.2, linestyle="--")
ax.set_title("Figure 4. Gantt chart, Prefinal Week 1 to Final Week 3 (bars = owner, diamonds = milestones)", fontsize=11)
for s in ["top", "right"]:
    ax.spines[s].set_visible(False)
plt.tight_layout()
plt.savefig(__file__.replace("gantt.py", "gantt.png"), dpi=170)
