#!/usr/bin/env python3
"""Fruit videos v2 (after ChatGPT/Gemini review): full-screen readable app cutaways during the line that
describes the app, subtitles in the safe middle zone, dead air trimmed, 4:47 time stamp, free-first end cards.
Usage: python3 assemble.py <key>|all  (EP_DATE=YYYY-MM-DD for the output name)"""
import os, re, subprocess, sys, json
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import spans2

HERE = os.path.dirname(os.path.abspath(__file__))
APP = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../../apps/mobile/store/review/2026-10-21_DinnerDrop_AppReview.mp4')
FONT = '/usr/share/fonts/truetype/google-fonts/Poppins-Bold.ttf'
CREAM, GREEN, GOLD = '0xfef9ee', '0x1a5c38', '0xe8a838'
OUT = os.path.join(HERE, 'out2'); os.makedirs(OUT, exist_ok=True)
WEEK, CARDS, LIST, CART = (88, 97), (54, 62), (110, 122), (136, 152)
SUB_Y, APP_SUB_Y = 1120, 1490

# clip, subtitle lines (spoken order), app segment, app label, which line the app cutaway covers (0-based), badge
VIDEOS = {
 'e5': ('FruitMoms_Ep5_GroceryStore', [
   ('c81.mp4', ["Forty minutes in this store\nand I still don't know\nwhat's for dinner!", "Why are you\neven in here?"], None, None, None, 'FRUIT MOMS  EP 5'),
   ('c82.mp4', ["DinnerDrop plans five dinners\nfor your budget and\nbuilds the whole list.", "From my\ncouch?"], WEEK, '5 dinners + the list. Done.', 0, None),
   ('c84.mp4', ["And the whole list goes straight\nto your Instacart cart.", "Then I'm leaving this\ncart right here!"], CART, 'Whole list in Instacart, 1 tap', 0, None),
 ], ['Skip the 40-minute grocery run'], 5, ('Lost in the grocery store?', 'meal planning for busy moms')),
 'e6': ('FruitMoms_Ep6_NuggetNight', [
   ('c91.mp4', ["Chicken nuggets.\nThird night in a row!", "We've had the same five\ndinners since July."], None, None, None, 'FRUIT MOMS  EP 6'),
   ('c92.mp4', ["DinnerDrop plans 5 new dinners\nthe kids will actually eat,\non your budget.", "Even for my\npicky one?"], WEEK, '5 new dinners. Your budget.', 0, None),
   ('c93.mp4', ["Just tell it what they won't eat.\nThen the whole list goes\nstraight to Instacart.", "Bye-bye,\nnugget night!"], CART, 'Whole list in Instacart, 1 tap', 0, None),
 ], ['Picky eaters? Covered.'], 6, ('Nugget night... again?', 'meal planning for busy moms')),
 'e7': ('FruitMoms_Ep7_HalloweenCandy', [
   ('c101.mp4', ["Halloween's tomorrow and all\nthey want for dinner is candy!", "And I haven't planned\na single meal."], None, None, None, 'FRUIT MOMS  EP 7'),
   ('c102.mp4', ["DinnerDrop plans five real dinners\non your budget,\nbefore the candy hits.", "Even on\nHalloween week?"], WEEK, '5 real dinners. Your budget.', 0, None),
   ('c103.mp4', ["And the whole list goes straight\nto your Instacart cart.", "Real dinner first,\nthen trick-or-treat!"], CART, 'Whole list in Instacart, 1 tap', 0, None),
 ], ['Real dinner before the candy'], 7, ('Candy for dinner?', 'Halloween week meal planning')),
 'e8': ('FruitMoms_Ep8_ExtraHour', [
   ('c111.mp4', ["We got an extra hour today\nand I still didn't plan dinner!", "What did you\neven do with it?"], None, None, None, 'FRUIT MOMS  EP 8'),
   ('c112.mp4', ["DinnerDrop plans five dinners\nfor your budget and\nbuilds the whole list.", "In less than\nan hour?"], WEEK, '5 dinners + the list. Done.', 0, None),
   ('c113.mp4', ["And the whole list goes straight\nto your Instacart cart.", "Best use of an\nextra hour ever!"], CART, 'Whole list in Instacart, 1 tap', 0, None),
 ], ['Clocks fell back. Dinner: planned.'], 8, ('Clocks fell back...', 'and dinner still isn\'t planned')),
 'e9': ('FruitMoms_Ep9_EmptyFridgeMonday', [
   ('c124.mp4', ["It's Monday night and the fridge\nis completely empty!", "The weekend\nate everything."], None, None, None, 'FRUIT MOMS  EP 9'),
   ('c122.mp4', ["DinnerDrop plans five dinners\nfor your budget and\nbuilds the whole list.", "Before\nTuesday?"], WEEK, '5 dinners + the list. Done.', 0, None),
   ('c123.mp4', ["And the whole list goes straight\nto your Instacart cart.", "Monday,\nhandled!"], CART, 'Whole list in Instacart, 1 tap', 0, None),
 ], ['Empty fridge? Monday: handled.'], 9, ('Empty fridge Monday?', 'the weekend ate everything')),
 'e10': ('FruitMoms_Ep10_PracticeRanLate', [
   ('c131.mp4', ["Practice ran late and it's\nalready six-thirty!", "And nobody knows\nwhat's for dinner."], None, None, None, 'FRUIT MOMS  EP 10'),
   ('c132.mp4', ["DinnerDrop plans five dinners\nfor your budget and\nbuilds the whole list.", "Even on\npractice nights?"], WEEK, '5 dinners + the list. Done.', 0, None),
   ('c133.mp4', ["And the whole list goes straight\nto your Instacart cart.", "Practice night,\nhandled!"], CART, 'Whole list in Instacart, 1 tap', 0, None),
 ], ['Practice night? Dinner: handled.'], 10, ('Practice ran late...', "and nobody planned dinner")),
 'e11': ('FruitMoms_Ep11_HumpDayLeftover', [
   ('c141.mp4', ["It's only Wednesday and all\nwe have left is one sad leftover!", "And three\nhungry kids."], None, None, None, 'FRUIT MOMS  EP 11'),
   ('c142.mp4', ["DinnerDrop plans five dinners\nfor your budget and\nbuilds the whole list.", "Even\nmidweek?"], WEEK, '5 dinners + the list. Done.', 0, None),
   ('c143.mp4', ["And the whole list goes straight\nto your Instacart cart.", "Hump day,\nhandled!"], CART, 'Whole list in Instacart, 1 tap', 0, None),
 ], ['Hump day? Dinner: handled.'], 11, ('Only Wednesday...', 'and the fridge is already empty')),
 'e12': ('FruitMoms_Ep12_TakeoutThursday', [
   ('c151.mp4', ["It's Thursday and we've ordered\ntakeout four nights in a row!", "The delivery guy\nknows our names."], None, None, None, 'FRUIT MOMS  EP 12'),
   ('c152.mp4', ["DinnerDrop plans five dinners\nfor your budget and\nbuilds the whole list.", "Even this late\nin the week?"], WEEK, '5 dinners + the list. Done.', 0, None),
   ('c153.mp4', ["And the whole list goes straight\nto your Instacart cart.", "Takeout Thursday,\ncanceled!"], CART, 'Whole list in Instacart, 1 tap', 0, None),
 ], ['Takeout again? Not tonight.'], 12, ('Takeout again?', 'four nights in a row...')),
 'e13': ('FruitMoms_Ep13_SundayScaries', [
   ('c161.mp4', ["It's Sunday night and I have\nzero dinners planned\nfor the whole week!", "Monday is\nTOMORROW!"], None, None, None, 'FRUIT MOMS  EP 13'),
   ('c162.mp4', ["DinnerDrop plans five dinners\nfor your budget and builds\nthe whole grocery list.", "In like...\na minute?"], WEEK, '5 dinners + the list. Done.', 0, None),
   ('c163.mp4', ["And the whole list goes straight\nto my Instacart cart.", "Sunday scaries,\ncanceled!"], CART, 'Whole list in Instacart, 1 tap', 0, None),
  ], ['Sunday scaries? Not this week.'], 13, ('Sunday night...', 'zero dinners planned')),
 'e14': ('FruitMoms_Ep14_TacoTuesday', [
   ('c171.mp4', ["It's Taco Tuesday...\nand we have\nzero tortillas!", "Again?!"], None, None, None, 'FRUIT MOMS  EP 14'),
   ('c172.mp4', ["DinnerDrop plans Taco Tuesday\nand puts the tortillas\nright on the list.", "Wait.\nReally?"], LIST, 'Tortillas? Already on the list.', 0, None),
   ('c173.mp4', ["And the whole list goes\nto my Instacart cart\nin one tap.", "Taco Tuesday,\nsaved!"], CART, 'Whole list in Instacart, 1 tap', 0, None),
  ], ['Taco Tuesday, handled.'], 14, ('Taco Tuesday...', 'zero tortillas')),
 'e15': ('FruitMoms_Ep15_DayOffDinner', [
   ('c181.mp4', ["No school today, and the kids\nalready want dinner\nat four o'clock!", "They had\nlunch at ten."], None, None, None, 'FRUIT MOMS  EP 15'),
   ('c182.mp4', ["DinnerDrop plans five dinners\nfor your budget and\nbuilds the whole list.", "Even on\na day off?"], WEEK, '5 dinners + the list. Done.', 0, None),
   ('c183.mp4', ["And the whole list goes straight\nto my Instacart cart.", "Day off,\nhandled!"], CART, 'Whole list in Instacart, 1 tap', 0, None),
  ], ['Day off? Dinner: handled.'], 15, ('Dinner at 4 PM?', 'no school today...')),
 'e16': ('FruitMoms_Ep16_OutOfEggs', [
   ('c191.mp4', ["I'm halfway through dinner\nand we're out of eggs!", "Who used\nthe last one?"], None, None, None, 'FRUIT MOMS  EP 16'),
   ('c192.mp4', ["DinnerDrop builds the whole\ngrocery list from your dinners,\nso nothing gets forgotten.", "Even the\neggs?"], LIST, 'Every ingredient. On the list.', 0, None),
   ('c193.mp4', ["And the whole list goes straight\nto my Instacart cart.", "Egg emergency,\nover!"], CART, 'Whole list in Instacart, 1 tap', 0, None),
  ], ['Out of eggs? Not again.'], 16, ('Out of eggs...', 'halfway through dinner')),
 'e17': ('FruitMoms_Ep17_FridayThe13th', [
   ('c201.mp4', ["It's Friday the 13th, and the\nscariest thing in this house\nis this fridge!", "Nobody planned\na single dinner."], None, None, None, 'FRUIT MOMS  EP 17'),
   ('c202.mp4', ["DinnerDrop plans five dinners\nfor your budget and\nbuilds the whole list.", "Even on\nFriday the 13th?"], WEEK, '5 dinners + the list. Done.', 0, None),
   ('c203.mp4', ["And the whole list goes straight\nto my Instacart cart.", "Bad luck,\ncancelled!"], CART, 'Whole list in Instacart, 1 tap', 0, None),
  ], ['Friday the 13th? Dinner: handled.'], 17, ('Friday the 13th...', 'and the fridge is empty')),
 'e18': ('FruitMoms_Ep18_BookedEveryNight', [
   ('c211.mp4', ["It's December. Every single\nnight is booked... and\nnobody planned dinner!", "Not one\nnight."], None, None, None, 'FRUIT MOMS  EP 18'),
   ('c212.mp4', ["DinnerDrop plans five quick\ndinners around your busy week\nand builds the whole list.", "Even this\nweek?"], WEEK, '5 quick dinners + the list.', 0, None),
   ('c213.mp4', ["And the whole list goes straight\nto my Instacart cart.", "December,\nhandled!"], CART, 'Whole list in Instacart, 1 tap', 0, None),
  ], ['Busy December? Dinner: handled.', "We don't deliver food. We plan it."], 18, ('Every night booked...', 'and nobody planned dinner')),
 'e19': ('FruitMoms_Ep19_CookiesForDinner', [
   ('c221.mp4', ["We baked six dozen\ncookies today...\nand zero dinners!", "The kids think\ncookies ARE dinner."], None, None, None, 'FRUIT MOMS  EP 19'),
   ('c222.mp4', ["DinnerDrop plans five quick\ndinners for the week and\nbuilds the whole list.", "Before the\nnext batch?"], WEEK, '5 quick dinners + the list.', 0, None),
   ('c223.mp4', ["And the whole list goes straight\nto my Instacart cart.", "Dinner first.\nCookies after!"], CART, 'Whole list in Instacart, 1 tap', 0, None),
  ], ['Cookie week? Dinner: handled.', "We don't deliver food. We plan it."], 19, ('Six dozen cookies...', 'and zero dinners')),
 'e20': ('FruitMoms_Ep20_WrappedUp', [
   ('c241.mp4', ["We wrapped presents all\nday... and nobody\nplanned dinner!", "The kids keep asking\nwhat's for dinner."], None, None, None, 'FRUIT MOMS  EP 20'),
   ('c242.mp4', ["DinnerDrop plans five quick\ndinners for the week and\nbuilds the whole list.", "Before the kids\nfind the cookies?"], WEEK, '5 quick dinners + the list.', 0, None),
   ('c243.mp4', ["And the whole list goes straight\nto my Instacart cart.", "Dinner's all\nwrapped up!"], CART, 'Whole list in Instacart, 1 tap', 0, None),
  ], ['Gift week? Dinner: handled.', "We don't deliver food. We plan it."], 20, ('Wrapped gifts all day...', 'and zero dinners')),
 'e21': ('FruitMoms_Ep21_PartyWeek', [
   ('c251.mp4', ["Three holiday parties this\nweek... and zero dinners\nplanned!", "And the kids still eat\nevery single night."], None, None, None, 'FRUIT MOMS  EP 21'),
   ('c252.mp4', ["DinnerDrop plans five quick\ndinners for the week and\nbuilds the whole list.", "Even on\nparty nights?"], WEEK, '5 quick dinners + the list.', 0, None),
   ('c253.mp4', ["And the whole list goes straight\nto my Instacart cart.", "Party week?\nDinner's covered!"], CART, 'Whole list in Instacart, 1 tap', 0, None),
  ], ['Party week? Dinner: handled.', "We don't deliver food. We plan it."], 21, ('Three parties this week...', 'and zero dinners')),
 'e22': ('FruitMoms_Ep22_SnowDay', [
   ('c261.mp4', ["Snow day! The kids ate every\nsnack by noon... and nobody\nplanned dinner!", "And the roads\nare a mess!"], None, None, None, 'FRUIT MOMS  EP 22'),
   ('c262.mp4', ["DinnerDrop plans five cozy\ndinners for the week and\nbuilds the whole list.", "Even soup\nnight?"], WEEK, '5 cozy dinners + the list.', 0, None),
   ('c263.mp4', ["And the whole list went straight\nto my Instacart cart.", "Snow day?\nDinner's covered!"], CART, 'Whole list in Instacart, 1 tap', 0, None),
  ], ['Snow day? Dinner: handled.', "We don't deliver food. We plan it."], 22, ('Snow day. Snacks gone...', 'and zero dinners')),
 'e23': ('FruitMoms_Ep23_ConcertNight', [
   ('c271.mp4', ["Holiday concert starts at six,\nwe won't be home till eight...\nand nobody planned dinner!", "And I'm still making\nthe reindeer costume!"], None, None, None, 'FRUIT MOMS  EP 23'),
   ('c272.mp4', ["DinnerDrop plans five easy\ndinners for the week and\nbuilds the whole list.", "Even on\nconcert night?"], WEEK, '5 easy dinners + the list.', 0, None),
   ('c273.mp4', ["And the whole list went straight\nto my Instacart cart.", "Concert night?\nDinner's covered!"], CART, 'Whole list in Instacart, 1 tap', 0, None),
  ], ['Concert night? Dinner: handled.', "We don't deliver food. We plan it."], 23, ('Concert at six. Home at eight...', 'and zero dinners')),
 'e24': ('FruitMoms_Ep24_InLawsIncoming', [
   ('c281.mp4', ["My in-laws land Friday, the\nguest room's a disaster...\nand nobody planned dinner!", "And they're staying\na whole week!"], None, None, None, 'FRUIT MOMS  EP 24'),
   ('c282.mp4', ["DinnerDrop plans five easy\ndinners for the week and\nbuilds the whole list.", "Even for\nsix people?"], WEEK, '5 easy dinners + the list.', 0, None),
   ('c283.mp4', ["And the whole list went straight\nto my Instacart cart.", "In-laws?\nDinner's covered!"], CART, 'Whole list in Instacart, 1 tap', 0, None),
  ], ['In-laws coming? Dinner: handled.', "We don't deliver food. We plan it."], 24, ('In-laws land Friday...', 'and zero dinners')),
 'e25': ('FruitMoms_Ep25_WinterBreak', [
   ('c291.mp4', ["School's out for two\nwhole weeks... and nobody\nplanned a single dinner!", "And they're\nalready hungry!"], None, None, None, 'FRUIT MOMS  EP 25'),
   ('c292.mp4', ["DinnerDrop plans five easy\ndinners for the week and\nbuilds the whole list.", "Even with the kids\nhome all day?"], WEEK, '5 easy dinners + the list.', 0, None),
   ('c293.mp4', ["And the whole list went straight\nto my Instacart cart.", "Winter break?\nDinner's covered!"], CART, 'Whole list in Instacart, 1 tap', 0, None),
  ], ['Winter break? Dinner: handled.', "We don't deliver food. We plan it."], 25, ('School\'s out for two weeks...', 'and zero dinners')),
 'e26': ('FruitMoms_Ep26_LastMinuteShopping', [
   ('c301.mp4', ["Mall all day, three gifts\nstill missing... and nobody\nplanned dinner!", "And I can't\nfeel my feet!"], None, None, None, 'FRUIT MOMS  EP 26'),
   ('c302.mp4', ["DinnerDrop plans five easy\ndinners for the week and\nbuilds the whole list.", "Even this close\nto Christmas?"], WEEK, '5 easy dinners + the list.', 0, None),
   ('c303.mp4', ["And the whole list went straight\nto my Instacart cart.", "Shopping week?\nDinner's covered!"], CART, 'Whole list in Instacart, 1 tap', 0, None),
  ], ['Shopping week? Dinner: handled.', "We don't deliver food. We plan it."], 26, ('Mall all day. Gifts missing...', 'and zero dinners')),
 'e27': ('FruitMoms_Ep27_SleepoverSaturday', [
   ('c311.mp4', ["Six kids sleeping over\ntonight... and nobody\nplanned dinner!", "And they all want\npancakes in the morning!"], None, None, None, 'FRUIT MOMS  EP 27'),
   ('c312.mp4', ["DinnerDrop plans five easy\ndinners for the week and\nbuilds the whole list.", "Even for a\nsleepover?"], WEEK, '5 easy dinners + the list.', 0, None),
   ('c313.mp4', ["And the whole list went straight\nto my Instacart cart.", "Sleepover?\nDinner's covered!"], CART, 'Whole list in Instacart, 1 tap', 0, None),
  ], ['Sleepover? Dinner: handled.', "We don't deliver food. We plan it."], 27, ('Six kids sleeping over...', 'and zero dinners')),
 'e28': ('FruitMoms_Ep28_TheMorningAfter', [
   ('c321.mp4', ["Sleepover's finally over...\nand they ate\nthe whole fridge!", "And it's only\nSunday night!"], None, None, None, 'FRUIT MOMS  EP 28'),
   ('c322.mp4', ["DinnerDrop plans five easy\ndinners for the week and\nbuilds the whole list.", "Even after\nthat sleepover?"], WEEK, '5 easy dinners + the list.', 0, None),
   ('c323.mp4', ["And the whole list went straight\nto my Instacart cart.", "Empty fridge?\nDinner's covered!"], CART, 'Whole list in Instacart, 1 tap', 0, None),
  ], ['Empty fridge? Dinner: handled.', "We don't deliver food. We plan it."], 28, ('Sleepover is over...', 'and the fridge is empty')),
}
DATE = os.environ.get('EP_DATE', '2026-10-29')

def run(a):
    r = subprocess.run(a, capture_output=True, text=True)
    if r.returncode: print(' '.join(a)[:600]); print(r.stderr[-2500:]); sys.exit(1)
    return r

def dur(f):
    return float(subprocess.run(['ffprobe','-v','quiet','-show_entries','format=duration','-of','csv=p=0',f],capture_output=True,text=True).stdout)

def esc(t): return t.replace('\\','\\\\').replace(':','\\:').replace("'", "’").replace('%','\\%').replace(',', '\\,')

def speech_spans(f, n):
    r = subprocess.run(['ffmpeg','-i',f,'-af','silencedetect=noise=-32dB:d=0.25','-f','null','-'],capture_output=True,text=True).stderr
    starts = [float(x) for x in re.findall(r'silence_start: ([\d.]+)', r)]
    ends = [float(x) for x in re.findall(r'silence_end: ([\d.]+)', r)]
    D = dur(f)
    sil = list(zip(starts, ends + [D] * (len(starts) - len(ends))))
    spans, t = [], 0.0
    for s, e in sil:
        if s - t > 0.15: spans.append([t, s])
        t = e
    if D - t > 0.15: spans.append([t, D])
    if not spans: spans = [[0.3, D - 0.3]]
    while len(spans) > n:
        gaps = [spans[i+1][0] - spans[i][1] for i in range(len(spans)-1)]
        i = gaps.index(min(gaps)); spans[i] = [spans[i][0], spans[i+1][1]]; del spans[i+1]
    while len(spans) < n:
        i = max(range(len(spans)), key=lambda k: spans[k][1]-spans[k][0]); a, b = spans[i]; m = (a+b)/2
        spans[i:i+1] = [[a, m], [m, b]]
    return spans

def subs(lines, spans, y, only=None, notin=None):
    fx = ''
    for k, (text, (a, b)) in enumerate(zip(lines, spans)):
        if only is not None and k != only: continue
        if notin is not None and k == notin: continue
        for j, ln in enumerate(text.split('\n')):
            fx += (f",drawtext=fontfile={FONT}:text='{esc(ln)}':fontsize=56:fontcolor=white:borderw=6:bordercolor=black"
                   f":x=(w-text_w)/2:y={y + j*74}:enable='between(t,{a:.2f},{b+0.25:.2f})'")
    return fx

def build(v):
    name, clips, end, ep, hook = VIDEOS[v]; nxt = ep + 1
    od = os.path.join(OUT, v); os.makedirs(od, exist_ok=True)
    parts = []
    for k, (f, lines, seg, label, cover, badge) in enumerate(clips):
        src = os.path.join(HERE, 'clips', f)
        spans = spans2.spans(src, lines)
        D = dur(src)
        p = os.path.join(od, f'p{k}.mp4')
        base = "[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,fps=30,setsar=1"
        chip = (f",drawtext=fontfile={FONT}:text='FOLLOW FOR EP {nxt}':fontsize=60:fontcolor=white:box=1:boxcolor=0xd62828:boxborderw=18:x=(w-text_w)/2:y=200"
                f",drawtext=fontfile={FONT}:text='14 DAYS OF FAMILY FREE · NO CARD':fontsize=50:fontcolor=0x1a1a1a:box=1:boxcolor={GOLD}:boxborderw=18:x=(w-text_w)/2:y=1560"
                f",drawtext=fontfile={FONT}:text='dinnerdrop.app/go/fruit':fontsize=64:fontcolor=white:box=1:boxcolor={GREEN}:boxborderw=24:x=(w-text_w)/2:y=1690") if k == len(clips) - 1 else ''
        bfx = (f",drawtext=fontfile={FONT}:text='{esc(badge)}':fontsize=46:fontcolor=white:box=1:boxcolor=0xd62828:boxborderw=16"
               f":x=60:y=150") if badge else ''
        bfx += chip
        if k == 0:
            bfx += (f",drawtext=fontfile={FONT}:text='{esc(hook[0])}':fontsize=66:fontcolor=white:box=1:boxcolor=0x1a1a1a@0.75:boxborderw=24:x=(w-text_w)/2:y=330:enable='lt(t,3.2)'"
                    f",drawtext=fontfile={FONT}:text='{esc(hook[1])}':fontsize=44:fontcolor=0x1a1a1a:box=1:boxcolor={GOLD}:boxborderw=14:x=(w-text_w)/2:y=470:enable='lt(t,3.2)'")
        if seg:
            a, b = spans[cover]; a0, b0 = min(a + 1.4, b - 1.5), min(D, b + 0.3)   # show the speaker first, then the app
            s, e = seg; sp = (b0 - a0 + 0.5) / (e - s); W = 620; H = int(1256 * W / 600)
            fc = (f"{base}{bfx}{subs(lines, spans, SUB_Y, notin=cover)}[bg];"
                  f"[1:v]trim={s}:{e},setpts=PTS-STARTPTS,setpts={sp:.4f}*PTS+{a0:.3f}/TB,crop=600:1256:0:48,scale={W}:{H},"
                  f"pad={W+12}:{H+12}:6:6:color=0xdddddd,fps=30[ph];"
                  f"color=c={CREAM}:s=1080x1920:r=30:d={D:.3f}[cr];"
                  f"[cr][ph]overlay=x=(W-w)/2:y=150:eof_action=pass,"
                  f"drawtext=fontfile={FONT}:text='{esc(label)}':fontsize=44:fontcolor={GREEN}:x=(w-text_w)/2:y=70"
                  f"{subs(lines, spans, APP_SUB_Y, only=cover)}[app];"
                  f"[bg][app]overlay=enable='between(t,{a0:.2f},{b0:.2f})',format=yuv420p[v]")
            inputs = ['-i', src, '-i', APP]
        else:
            fc = f"{base}{bfx}{subs(lines, spans, SUB_Y)},format=yuv420p[v]"
            inputs = ['-i', src]
        run(['ffmpeg','-y','-v','error',*inputs,'-filter_complex',fc,'-map','[v]','-map','0:a','-t',f'{D:.3f}',
             '-c:v','libx264','-crf','20','-preset','medium','-c:a','aac','-b:a','160k','-ar','44100','-ac','2',p])
        parts.append(p)
    # End card (3.6 s): tagline(s), then the offer and a big website button.
    tags = [c for c in end if '.app' not in c and not c.lower().startswith('plan free')]
    fx = f"drawtext=fontfile={FONT}:text='Follow for Ep {nxt}':fontsize=84:fontcolor=white:box=1:boxcolor=0xd62828:boxborderw=22:x=(w-text_w)/2:y=280"
    fx += f",drawtext=fontfile={FONT}:text='DinnerDrop':fontsize=116:fontcolor={GOLD}:x=(w-text_w)/2:y=500"
    y = 690
    for c in tags:
        fx += f",drawtext=fontfile={FONT}:text='{esc(c)}':fontsize={72 if len(c) < 24 else 56}:fontcolor=white:x=(w-text_w)/2:y={y}"; y += 100
    y += 40
    fx += f",drawtext=fontfile={FONT}:text='Plan your week free':fontsize=70:fontcolor=white:x=(w-text_w)/2:y={y}"
    fx += f",drawtext=fontfile={FONT}:text='14 days of Family free. No card.':fontsize=50:fontcolor={GOLD}:x=(w-text_w)/2:y={y+95}"
    fx += f",drawbox=x=90:y={y+200}:w=900:h=150:color={GOLD}:t=fill"
    fx += f",drawtext=fontfile={FONT}:text='dinnerdrop.app/go/fruit':fontsize=64:fontcolor=0x1a1a1a:x=(w-text_w)/2:y={y+242}"
    ep = os.path.join(od, 'end.mp4')
    run(['ffmpeg','-y','-v','error','-f','lavfi','-i',f'color=c={GREEN}:s=1080x1920:d=4.0:r=30,{fx},format=yuv420p,setsar=1',
         '-f','lavfi','-i','anullsrc=r=44100:cl=stereo','-t','4.0','-c:v','libx264','-crf','20','-c:a','aac','-b:a','160k',ep])
    lst = os.path.join(od, 'l.txt'); open(lst,'w').write(''.join(f"file '{p}'\n" for p in parts + [ep]))
    final = os.path.join(OUT, f'{DATE}_{name}.mp4')
    run(['ffmpeg','-y','-v','error','-f','concat','-safe','0','-i',lst,'-c:v','libx264','-crf','20','-preset','medium',
         '-c:a','aac','-b:a','160k','-movflags','+faststart',final])
    print(json.dumps({'video': v, 'seconds': round(dur(final), 1), 'file': final}))

for v in (VIDEOS if sys.argv[1] == 'all' else [sys.argv[1]]):
    build(v)
