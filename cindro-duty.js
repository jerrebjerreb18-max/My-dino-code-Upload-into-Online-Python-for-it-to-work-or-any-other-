const fireCalls = ["Brush fire", "Structure fire", "Vehicle fire", "Fire alarm", "Rescue", "Vehicle extrication", "Hazmat response"];
const medicalCalls = ["Medical call", "Patient transport", "On-scene treatment", "Standby"];
export const services = {
  police: {name:"Law enforcement", types:["Citation", "Arrest", "Warning", "Traffic stop", "Pursuit", "Incident report"]},
  rescue: {name:"Fire & EMS", types:[...fireCalls, ...medicalCalls]},
  fire: {name:"Fire & Rescue", types:fireCalls},
  ems: {name:"EMS", types:medicalCalls},
  dot: {name:"Transportation", types:["Tow", "Road closure", "Vehicle recovery", "Roadside assistance", "Debris removal"]},
  general: {name:"Other", types:["Incident report", "Assistance", "Training", "Patrol"]}
};

export function suggestService(name) {
  if (/\b(fire|fd|rescue|firefighters?)\b/i.test(name)) return "rescue";
  if (/\b(medical|ambulance|ems|paramedics?)\b/i.test(name)) return "ems";
  if (/\b(police|sheriff|pd|patrol|troopers?|wsp|law enforcement)\b/i.test(name)) return "police";
  if (/\b(dot|transportation|tow)\b/i.test(name)) return "dot";
  return "general";
}

export function needsPlayer(type) {
  return ["Citation","Arrest","Warning"].includes(type);
}

export function checkReport(service, body) {
  if (!Object.hasOwn(services,service) || !services[service].types.includes(body.type)) return "Choose a report type for this department.";
  if (needsPlayer(body.type) && (typeof body.player!=="string" || !/^[a-zA-Z0-9_]{3,20}$/.test(body.player))) return "Enter the player's Roblox username.";
  for (const [field,max,label] of [["location",80,"in-game location"],["notes",400,"summary"]]) {
    const value = body[field];
    if (typeof value !== "string" || !value.trim() || value.length>max || /[\p{Cf}\u0000]/u.test(value)) return "Enter the "+label+" of up to "+max+" characters.";
  }
  return "";
}
