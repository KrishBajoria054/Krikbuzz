"""Build the demo's pre-match T20I sample from Cricsheet (ODC-By 1.0).

python3 scripts/player_data.py /path/to/t20s_male_json.zip > src/cricket/form.json
"""
import hashlib
import json
import sys
import zipfile

START, FIXTURE = "2021-01-01", "2025-11-06"
NAMES = {
    "India": ["Abhishek Sharma", "Shubman Gill", "Shivam Dube", "Suryakumar Yadav",
              "Tilak Varma", "Jitesh Sharma", "Washington Sundar", "Axar Patel",
              "Arshdeep Singh", "Varun Chakravarthy", "Jasprit Bumrah"],
    "Australia": ["Mitchell Marsh", "Matthew Short", "Josh Inglis", "Tim David",
                  "Josh Philippe", "Marcus Stoinis", "Glenn Maxwell", "Ben Dwarshuis",
                  "Xavier Bartlett", "Nathan Ellis", "Adam Zampa"],
}
PHASES = ["powerplay", "middle", "death"]
EVENTS = ["dot", "one", "two", "three", "four", "six", "wicket", "wide", "noBall"]
KINDS = ["caught", "bowled", "lbw", "stumped"]
CREDITED = {"caught": 0, "caught and bowled": 0, "bowled": 1, "lbw": 2, "stumped": 3, "hit wicket": 1}


def counts():
    return [[0] * len(EVENTS) for _ in PHASES]


def roster(match):
    info = match["info"]
    assert info["dates"][0] == FIXTURE
    players = {}
    registry = info["registry"]["people"]
    for side, names in NAMES.items():
        for pos, (short, name) in enumerate(zip(info["players"][side], names, strict=True), 1):
            players[registry[short]] = dict(name=name, side=side, position=pos, overs=[],
                batting=counts(), bowling=counts(), kinds=[0]*4, games=0,
                runs=0, faced=0, outs=0, wickets=0, conceded=0, legal=0)
    for innings in match["innings"]:
        for over in innings["overs"]:
            pid = registry[over["deliveries"][0]["bowler"]]
            players[pid]["overs"].append(over["over"] + 1)
    # Australia were dismissed during over 19. Give Arshdeep his fourth over.
    players["244048f6"]["overs"].append(20)
    return players


def build(archive):
    players = roster(json.loads(archive.read("1478910.json")))
    league = counts()
    positions = [counts() for _ in range(3)]
    kinds = [0]*4
    no_ball_runs = [0]*7
    digest = hashlib.sha256()
    games = 0
    for path in sorted(archive.namelist()):
        if not path.endswith(".json"):
            continue
        raw = archive.read(path)
        match = json.loads(raw)
        info = match["info"]
        if not (START <= info["dates"][0] < FIXTURE and info["gender"] == "male"
                and info["team_type"] == "international" and info["match_type"] == "T20"
                and set(info["teams"]).intersection(NAMES)):
            continue
        registry = info["registry"]["people"]
        games += 1
        digest.update(raw)
        for side, lineup in info["players"].items():
            for name in lineup:
                p = players.get(registry[name])
                if p and p["side"] == side:
                    p["games"] += 1
        for innings in match["innings"]:
            if innings.get("super_over"):
                continue
            order = {}
            for over in innings["overs"]:
                phase = 0 if over["over"] < 6 else 1 if over["over"] < 15 else 2
                for d in over["deliveries"]:
                    bat, bowl = registry[d["batter"]], registry[d["bowler"]]
                    for name in (d["batter"], d["non_striker"]):
                        order.setdefault(name, len(order)+1)
                    pos = order[d["batter"]]
                    group = 0 if pos <= 3 else 1 if pos <= 7 else 2
                    runs = d["runs"]["batter"]
                    extras = d.get("extras", {})
                    wide, nb = extras.get("wides", 0), extras.get("noballs", 0)
                    kind = None
                    for w in d.get("wickets", []):
                        out = registry[w["player_out"]]
                        if out in players and w["kind"] not in ("retired hurt", "retired not out"):
                            players[out]["outs"] += 1
                        if out == bat and w["kind"] in CREDITED:
                            kind = CREDITED[w["kind"]]
                    if bat in players:
                        players[bat]["runs"] += runs
                        players[bat]["faced"] += int(not wide)
                    if bowl in players:
                        p = players[bowl]
                        p["conceded"] += runs + wide + nb
                        p["legal"] += int(not (wide or nb))
                        p["wickets"] += int(kind is not None)
                    # Keep illegal balls separate. Byes have no off-bat runs.
                    if wide:
                        event = 7
                    elif nb:
                        event = 8
                        if runs in (0,1,2,3,4,6):
                            no_ball_runs[runs] += 1
                    elif kind is not None:
                        event = 6
                        kinds[kind] += 1
                        if bowl in players:
                            players[bowl]["kinds"][kind] += 1
                    elif runs in (0,1,2,3,4,6):
                        event = min(runs, 5)
                    else:
                        continue
                    league[phase][event] += 1
                    positions[group][phase][event] += 1
                    if bat in players:
                        players[bat]["batting"][phase][event] += 1
                    if bowl in players:
                        players[bowl]["bowling"][phase][event] += 1
    return dict(source="Cricsheet https://cricsheet.org/downloads/t20s_male_json.zip",
                license="https://opendatacommons.org/licenses/by/1-0/", sampleSHA256=digest.hexdigest(),
                fromDate=START, beforeDate=FIXTURE, games=games, phases=PHASES, events=EVENTS,
                dismissals=KINDS, league=league, positions=positions, kinds=kinds,
                noBallRuns=no_ball_runs, players=players)


if __name__ == "__main__":
    with zipfile.ZipFile(sys.argv[1]) as archive:
        data = build(archive)
    # One array per phase keeps raw counts inspectable in diffs.
    import re
    print(re.sub(r"\[\s*\d[\d,\s]*\]", lambda m: json.dumps(json.loads(m[0])), json.dumps(data, indent=2)))
