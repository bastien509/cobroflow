#!/bin/bash
# Records Android takes while driving the real CobroFlow app over adb.  usage: phone.sh <take>
# Every AI answer is real (Firebase AI Logic, cloud fallback on this phone); nothing is mocked.
export MSYS_NO_PATHCONV=1
A="$LOCALAPPDATA/Android/Sdk/platform-tools/adb.exe"; D="-s R5CWC3TLZEF"
OUT="$(dirname "$0")/raw"; mkdir -p "$OUT"
RECEIPT_URI="content://media/external/images/media/1001058952"
bnd() { "$A" $D shell uiautomator dump /sdcard/u.xml >/dev/null; "$A" $D shell cat /sdcard/u.xml | tr '>' '\n' | grep "$1" | grep -o 'bounds="[^"]*"' | sed -E 's/.*\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\].*/\1 \2 \3 \4/' | awk '{print int(($1+$3)/2)" "int(($2+$4)/2)}'; }
tap() { local p; p=$(bnd "$1" | ${2:-head} -1); [ -n "$p" ] && "$A" $D shell input tap $p; }
swipe() { "$A" $D shell input swipe 720 $1 720 $2 ${3:-900}; }
start_app() { "$A" $D shell am start -n com.petiht.cobroflow/.MainActivity >/dev/null 2>&1; sleep 3; }
rec_start() { "$A" $D shell "screenrecord --bit-rate 20000000 --time-limit 170 /sdcard/take.mp4" & REC=$!; sleep 1.5; }
rec_stop() { "$A" $D shell pkill -INT screenrecord; wait $REC 2>/dev/null; sleep 1.5; "$A" $D pull /sdcard/take.mp4 "$OUT/$1.mp4" >/dev/null && echo "saved $1 $(ffprobe -v error -show_entries format=duration -of csv=p=0 "$OUT/$1.mp4")s"; }
# scroll until a text is above a given y
seek() { for i in 1 2 3 4 5 6 7 8; do local p; p=$(bnd "$1" | head -1); local y; y=$(echo "$p" | awk '{print $2}'); [ -n "$y" ] && [ "$y" -lt "${2:-2300}" ] && return 0; swipe 2300 1500 700; sleep 0.7; done; }

case "$1" in
  home)
    start_app; "$A" $D shell input keyevent 4; start_app
    tap 'text="EN"'; tap 'text="Overview"'; sleep 1; swipe 900 2400 400; sleep 1
    rec_start; sleep 4; swipe 2300 1500 2200; sleep 2.5; swipe 2300 1600 2200; sleep 2.5
    tap 'text="Today"'; sleep 3; swipe 2300 1400 2500; sleep 2.5; swipe 1300 2400 1500; sleep 1.5
    rec_stop home ;;
  draft)
    start_app; tap 'text="Today"'; sleep 1.5; swipe 900 2400 400; sleep 1
    rec_start; sleep 2
    seek 'text="Pedro Construcción"' 2500; tap 'text="Pedro Construcción"'; sleep 3
    tap 'text="Draft with AI"'; sleep 8
    swipe 2300 1550 1600; sleep 4.5; swipe 2300 1900 1200; sleep 3.5
    rec_stop draft ;;
  reply)
    # assumes the Pedro account is open (after the draft take)
    seek 'text="Use an example reply"' 2000; sleep 0.5
    rec_start; sleep 1.5
    tap 'text="Use an example reply"'; sleep 2
    tap 'text="Understand reply"'; sleep 7
    seek 'text="Record"' 2600; sleep 1; swipe 2100 1700 1200; sleep 4.5
    rec_stop reply ;;
  receipt)
    start_app; tap 'text="Overview"'; sleep 1; tap 'text="Payments"'; sleep 2
    rec_start; sleep 2
    tap 'text="Reused ref."'; sleep 3; tap 'text="Yes, this once"'; sleep 6
    swipe 2300 1400 1800; sleep 3; swipe 2300 1500 1800; sleep 5
    rec_stop receipt ;;
  inspector)
    start_app; "$A" $D shell input keyevent 4; sleep 1.5; tap 'text="Overview"'; sleep 1
    rec_start; sleep 1.5; tap 'text="Hybrid"' tail; sleep 3.5; swipe 2300 1300 2500; sleep 3; swipe 2300 1300 2500; sleep 3
    rec_stop inspector ;;
esac
