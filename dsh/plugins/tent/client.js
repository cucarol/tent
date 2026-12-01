// DSH loads browser plugins as registered CommonJS factories.
window.__ModuleLoader__.load({
  id: "dsh-tent",
  factory(require) {
    const { createElement, useEffect, useState } = require("react");
    const kind = "tent";
    const id = "dsh-tent/graph";
    const base = (sessionId) =>
      new URL("./tent/" + encodeURIComponent(sessionId) + "/", document.baseURI);

    function TentButton({ sessionId, useProjection, open }) {
      const cwd = useProjection("workingDirectory");
      const [available, setAvailable] = useState(false);
      useEffect(() => {
        const request = new AbortController();
        setAvailable(false);
        fetch(new URL("_available", base(sessionId)), { signal: request.signal })
          .then((result) => {
            if (!request.signal.aborted) setAvailable(result.status === 204);
          })
          .catch(() => {});
        return () => request.abort();
      }, [sessionId, cwd]);
      if (!available) return null;
      return createElement(
        "button",
        {
          type: "button",
          title: "Tent",
          "aria-label": "Tent",
          onClick: open,
          style: {
            display: "grid",
            placeItems: "center",
            width: 28,
            height: 28,
            border: 0,
            borderRadius: 6,
            background: "transparent",
            color: "inherit",
            cursor: "pointer",
          },
        },
        createElement("span", {
          "aria-hidden": true,
          style: {
            width: 16,
            height: 16,
            background: "currentColor",
            mask: "url(" + new URL("_icon", base(sessionId)).href + ") center / contain no-repeat",
          },
        }),
      );
    }

    function TentPane({ sessionId, useProjection }) {
      const cwd = useProjection("workingDirectory");
      return createElement("iframe", {
        key: cwd,
        title: "Tent",
        src: base(sessionId).href,
        style: { display: "block", width: "100%", height: "100%", border: 0 },
      });
    }

    function apply(ctx) {
      ctx.effect(() => ctx.sidebarRightTabs.register({ id, kind, title: () => "Tent" }));
      ctx.slots.inject("sidebar.right.pane.tab", () =>
        ctx.slots.register(
          { name: "sidebar.right.pane.tab", key: id, inject: (sessionId) => ({ sessionId }) },
          TentPane,
        ),
      );
      ctx.slots.inject("conversation.session.header.utilities", () =>
        ctx.slots.register(
          {
            name: "conversation.session.header.utilities",
            id: kind,
            order: -6,
            inject: (sessionId) => ({
              sessionId,
              open: () => ctx.sidebarRight.openTab(kind, { params: { sessionId } }),
            }),
          },
          TentButton,
        ),
      );
    }

    return { inject: ["slots", "sidebarRightTabs", "sidebarRight"], apply };
  },
});
