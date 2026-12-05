// Include every server field: edits, deletion and other readers affect rendering.
export function messageSignature(messages){return JSON.stringify(messages);}
