/** A date as the database writes its timestamps, so that both compare */
export const databaseTime = (date: Date) => date.toISOString().replace('T', ' ').replace('Z', '');
