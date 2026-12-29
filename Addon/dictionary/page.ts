xgn.onMessage((message: { do: string }) => (message.do === "selection" ? String(getSelection()).trim().slice(0, 200) : undefined));
