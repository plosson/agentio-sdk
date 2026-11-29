// Package agentio calls agentio services from Go by running the agentio
// command line: c := agentio.New(); r, err := c.Gmail.List(ctx, agentio.GmailListParams{Limit: "5"}).
//
// The service methods are generated from agentio's own command reference;
// this package holds the runtime they call. agentio must be installed.
package agentio
