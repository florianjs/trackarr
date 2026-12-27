/** Changed before panic purges activity. A delayed write with the previous
 * value cannot recreate journal entries or counters after the purge. */
export const MCP_ACTIVITY_GENERATION = 'mcp:activity:generation';
