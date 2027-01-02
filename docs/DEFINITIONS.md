# Definitions

What each word means in HA Overwatch: in the app, its messages and its documentation. The owner approved these on 2026-12-25 (D-099).

- Only alarms are Armed or Disarmed. Zones are On or Off.
- An alarm is **triggered**. It is never "set off" and never "goes off", because that reads like switching it off.
- Do not use enabled, disabled, active or inactive for alarms, zones or devices.

## Alarms

| Word | Meaning | Replaces |
|------|---------|----------|
| **Alarm** | A set of zones you arm and disarm together, with its own settings. |  |
| **Armed** | All its zones are on. A detection can trigger it. |  |
| **Partial** | Armed, but at least one of its zones is off. |  |
| **Disarmed** | A detection doesn't trigger the alarm. It can still send a report, run the alarm's actions for Disarmed, and start automations. |  |
| **Arming** | Time to leave before it is Armed. |  |
| **Pending** | Something was detected. Time to disarm before it is Triggered. |  |
| **Triggered** | A detection in a zone that is on has triggered an Armed alarm. Its alerts and actions run. | Goes off, set off |

### The three levels

An alarm is at one of these, and one tap changes it (D-106).

| Level | When to use it | What a detection does |
|---|---|---|
| **Armed, zones on** | Most security: nobody is there. | Triggers the alarm, or what you chose for that kind. |
| **Disarmed, zones on** | Cautious: you are home, but not in that area. | What you chose for "Disarmed, zone on". The alarm is not triggered. |
| **Disarmed, zones off** | You are probably in that area. | What you chose for "Zone off", if anything. |

### Automatic level

| Word | Meaning |
|---|---|
| **Someone goes out** | A chosen door opens just after movement inside: the alarm is disarmed for the minutes set, then arms again (D-047). Not "pause", which is only a name in the code. |
| **Someone is let in** | Access is granted at a chosen gate or door: the alarm is disarmed until that has closed and the minutes set are over (D-145). |
| **Disarmed until ... closes** | A door that the alarm was disarmed for is open. The minutes start when it closes (D-144). |
| **Arm it again** | When an alarm that was disarmed for someone arms again: **after a set time**, or **when nobody is there any more**, which is after that long without movement in the alarm's own zones (D-149). |
| **Who's home, day and night** | The part of the alarm editor with the automatic level. |
| **Automatic level** | Rules by which an alarm changes its own level (D-111). Off, Only report or On, for each alarm. |
| **Only report** | The rules change nothing. The Reports page lists what they would have done, and why. |
| **In the area** | Someone just came home and the alarm has not armed again since. |
| **Night** | Sunset to sunrise. |
| **By hand** | A person changed the alarm or one of its zones, on a dashboard or in Home Assistant. |
| **Guests** | One switch for the whole home: people are staying who are not in Home Assistant. The rules then go no higher than Disarmed, zones on, unless the alarm may still be armed. |

## Zones

| Word | Meaning | Replaces |
|------|---------|----------|
| **Zone** | An area on the floor plan, with its devices. |  |
| **On** | A detection here triggers its alarms that are Armed. | Armed |
| **Off** | A detection here doesn't trigger an alarm. It can still send a report, run an alarm's actions for Zone off, and start automations. | Disarmed, not armed |
| **Detecting** | A device in the zone is seeing or hearing something now. | Triggered |
| **Clear** | Nothing is detected now. | Cleared |
| **Fault** | A device can't be reached, so the zone may miss something. |  |
| **Outside, Inside** | Where the zone is: a tick in the Zone Editor. Not ticked is inside. |  |

## What happens

| Word | Meaning | Replaces |
|------|---------|----------|
| **Detection** | One device noticing a person, animal, vehicle, motion, open door or sound. | Trigger, event |
| **Trigger** | The choice that lets a detection trigger the alarm. | Alarm (the red button) |
| **Report** | A message with pictures of what was detected, by email or phone. | Incident report |
| **Severity** | How much a detection matters, always with the reason (D-115): **Alarm**, **Check** or **Ordinary**. |  |
| **Check** | Someone has to look at it. By default a person, vehicle, door or window while everyone is out, at night, or in a zone that is on. |  |
| **Ordinary** | It needs no checking. It is in the History and the Alarm Summary, but not emailed by itself. |  |
| **Visit** | What one zone detected of one kind, such as a person, until five minutes passed without it. A report shows it as one block with its start, its end and up to three pictures (D-119). |  |
| **Too short** | A detection that did not last as long as the alarm asks (D-127). The alarm does nothing with it; the History lists it. |  |
| **Seen again within** | Lost for a moment and seen again within this time is still the same detection. |  |
| **Actions** | What an alarm does itself, such as turning on lights. Each action is ticked for when it runs: Alarm triggered; Armed, not triggered; Disarmed, zone on; Zone off. It runs for the kinds of detection set to Actions in that case. | Response |
| **Automation** | A rule made in the Automation Editor. It can start from any detection, Armed or not. |  |
| **Alert** | A phone notification sent the moment an alarm is triggered. | Instant alert |
| **Acknowledge** | Hide the last triggered notice until the next one. |  |

## What a detection does

Each alarm decides for itself, by its own state and that of the zone.

| | Alarm Armed, zone on | Alarm Disarmed, zone on | Zone off |
|---|---|---|---|
| **Choices for each kind of detection** | Trigger or Report, with or without Actions, or nothing (D-129) | Report, Actions, both or neither | Report, Actions, both or neither |
| **Automations** | Can start | Can start | Can start |

Arming an alarm turns all its zones on, and disarming it turns them all off, also zones it shares with other alarms (D-038). A single zone can be turned on or off by itself. An alarm is also Armed when all its zones have been turned on, unless that is unticked for the alarm (D-102); then its zones can be on while it is Disarmed. Putting an alarm on "Disarmed, zones on" does the same for once, until it is armed again, its zones are all turned on by something else, or its last zone is turned off (D-106).

## Devices

### Sensors and doors

| Word | Meaning | Replaces |
|------|---------|----------|
| **Detecting** | A sensor sees or hears something now: person, animal, vehicle, motion, smoke, gas or sound. | Detected, triggered, active |
| **Clear** | The sensor sees and hears nothing now. | Inactive |
| **Open, Closed** | Doors, windows, gates and garage doors. | Triggered, active |
| **Locked, Unlocked** | Locks. |  |

### Sirens, lights and switches

| Word | Meaning | Replaces |
|------|---------|----------|
| **Sounding** | The siren is making noise. The button for it says Sound. | On |
| **Silent** | The siren is quiet. The button for it says Silence. | Off |
| **On, Off** | Lights and switches. |  |

### Cameras

| Word | Meaning | Replaces |
|------|---------|----------|
| **Live** | Moving video. |  |
| **Snapshot** | A still picture that is refreshed. |  |

### Any device

| Word | Meaning | Replaces |
|------|---------|----------|
| **Fault** | It can't be reached, or reports an error. | Unavailable |
| **Ignored** | You told Overwatch not to use it in this zone. | Ghosted |

## Colours

The same thing has the same colour everywhere: in the app, on the Home Assistant card, in emails and in PDFs (D-107). A colour has more than one shade, because it must be readable where it stands. The word is always there as well, so nobody has to tell red from green.

![The colours below, as they look](colours.svg)

### Alarms

An alarm's colour is only about the alarm and never about its zones.

| Status | Text on dark pages | Dot | With white text | Colour |
|--------|--------------------|-----|-----------------|--------|
| **Armed** | `#ff6b61` | `#ff3b30` | `#c62828` | Red |
| **Partial** | `#ff9f0a` | `#ff9500` | `#b45309` | Orange |
| **Arming** | `#ff9f0a` |  | `#b45309` | Orange |
| **Pending** | `#ff9f0a` |  | `#b45309` | Orange, flashing on the card |
| **Triggered** | `#ff6b61` | `#ff3b30` | `#d50000` | Red, flashing |
| **Disarmed** | `#32d74b` | `#32d74b` | `#2e7d32` | Green |
| **Fault** |  |  | `#b45309` | Orange, on the card when Overwatch does not answer |

"With white text" is for the Home Assistant card, emails and PDFs.

An alarm that waits for an open door is Disarmed and stays green. The notice under it that names the door has the orange of something to look at.

### Zones

Zones are blue or grey, so that they cannot be taken for alarms. A zone that is Detecting flashes in one of the colours below this table.

| State | Text on dark pages | Dot | With white text | Colour |
|-------|--------------------|-----|-----------------|--------|
| **On** | `#7cc0ff` | `#7cc0ff` | `#1f6fb5` | Blue |
| **Off** | `#c3c7cc` |  | `#555a60` | Grey. Its dot is the zone's own colour, faint |
| **Fault** | `#ff9f0a` | `#ff9500` | `#b45309` | Orange, for devices too |

### Locks

Green means go: you can walk in. A door's own symbol on the floor plan is about the door, open or closed; its lock is the padlock beside it.

| State | Text on dark pages | Dot | Colour |
|-------|--------------------|-----|--------|
| **Locked** | `#ff6b61` | `#ff3b30` | Red |
| **Unlocked** | `#32d74b` | `#34c759` | Green |
| **Jammed** | `#ff9f0a` | `#ff9500` | Orange, as a Fault |

### A zone that is Detecting

One colour for what a detection means there now, the same for every kind of detection (D-150). It is the same on the floor plan, in the status list, in the zone pop-up and in the floor picker, and it cannot be changed.

| Detecting | Text on dark pages | Dot | Colour |
|-----------|--------------------|-----|--------|
| **Armed** | `#ff6b61` | `#ff3b30` | Red, flashing. An alarm that is Armed or Partial has this zone, and the zone is on |
| **Zone on** | `#7cc0ff` | `#0a84ff` | Blue, flashing. The zone is on, and every alarm with it is Disarmed |
| **Zone off** | `#c3c7cc` | `#868d94` | Grey, flashing. The zone is off |

- A zone in several alarms is red as soon as one of them is Armed.
- Smoke and gas are always red.
- For several zones together, such as a group or a floor, red comes before blue.
- While Overwatch doesn't know the alarms yet, a zone that is on is red.

### Doors on the floor plan

| Door | Dot | Colour |
|------|-----|--------|
| **Open** | `#ff6b35` | Orange-red, also when its zone is off, so that it never looks closed |
| **Closed** | `#34c759` | Green |

### Severity in reports

The colour of a report's heading, and of the word and the block of each visit. The word always stands with it.

| Severity | With white text | Behind a block |
|----------|-----------------|----------------|
| **Alarm** | `#b3141d` | `#fbe3e4` |
| **Check** | `#b45309` | `#fff3d1` |
| **Ordinary** | `#555a60` | `#f1f3f5` |

### Detections in reports

No red or green here, because in a report those say Armed and Disarmed.

| Detection | With white text |
|-----------|-----------------|
| **Person** | `#6a2c91` |
| **Animal** | `#8a4b08` |
| **Vehicle** | `#0b5c8a` |
| **Motion** | `#4d5760` |
| **Door** | `#33475b` |
| **Window** | `#33475b` |
| **Smoke** | `#17191c` |
| **Gas** | `#17191c` |
| **Sound** | `#0f6b6b` |

### Who set a timer

On the Home Assistant alarm card, the name after "set by" stands in a colour of its own, so a glance says who it was. Home Assistant always has the same one; any other name always gets the same one of the rest. None of them is red, orange, green, blue or grey, which say something about alarms and zones.

| Who | With white text | Colour |
|-----|-----------------|--------|
| **Home Assistant** | `#3949ab` | Indigo |
| **Name 1** | `#7b1fa2` | Purple |
| **Name 2** | `#00695c` | Teal |
| **Name 3** | `#ad1457` | Pink |
| **Name 4** | `#6d4c41` | Brown |
| **Name 5** | `#827717` | Olive |

To change a colour, change it here and in the code. `scripts/test-colours.js` fails when the two differ.

## Names in Home Assistant and in the code

Entity ids, attributes and stored settings keep their names, so automations that use them keep working. Some of those names have an older word: a zone's switch is `on` or `off`, but attributes such as `disarmed_zones` list the zones that are off, and `triggered_disarmed` means that something was detected while the alarm was Disarmed or the zone off.
