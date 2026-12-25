# Feature spec

## Value to a property owner

A docked drone sees each part of a site for a few minutes a day. Watching the footage takes hours, and the footage hides its own gaps: an empty log can mean "nothing happened" or "nobody was looking". The agent watches every frame, speaks up within seconds when something needs a person, and is explicit about what it did not see.

## Key requirements

1. **Alert on what matters, once.** Raise fire, intrusion, a person down or a weapon on the first frame. Raise behaviour that needs time, such as loitering or repeated visits, even when the drone looks away in between. One situation gives one alert, with a reason, evidence frames and a recommended action.
2. **Remember the day.** Recognise the same vehicle across sorties, count its visits, and answer questions by time, object or place from a frame-by-frame index.
3. **Never report "unseen" as "empty".** Record where the camera pointed in every frame. Use that record in counts, alerts and answers, and to choose where to fly next.

## Out of scope for the prototype

Live drone control, face or number-plate recognition, several drones, user accounts.
