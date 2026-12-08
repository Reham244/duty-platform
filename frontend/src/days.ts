// Day numbers follow JavaScript and the database: 0 = Sunday ... 6 = Saturday.
export const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

// The order the screens show the days in. This is the only place to change the first day of the week.
// Saturday first (as in Egypt): [6, 0, 1, 2, 3, 4, 5]. Sunday first: [0, 1, 2, 3, 4, 5, 6].
export const weekOrder = [6, 0, 1, 2, 3, 4, 5];