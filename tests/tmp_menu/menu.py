import ctypes, ctypes.wintypes as w, http.server, json, os, subprocess, sys, tempfile, threading, time
u=ctypes.WinDLL("user32"); u.SetProcessDPIAware()
hits=[]
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(s):
        hits.append(s.path)
        b=b"<!doctype html><title>t</title><body style='height:3000px'><p>Hello page</p><input style='position:absolute;left:300px;top:200px;width:200px'>"
        s.send_response(200); s.send_header("content-type","text/html"); s.send_header("content-length",str(len(b))); s.end_headers(); s.wfile.write(b)
    def log_message(s,*a): pass
srv=http.server.ThreadingHTTPServer(("127.0.0.1",0),H); threading.Thread(target=srv.serve_forever,daemon=True).start()
url=f"http://127.0.0.1:{srv.server_port}/page"
prof=tempfile.mkdtemp(); os.makedirs(prof+"/config"); json.dump({"onboardingCompleted":True,"updates":{"autoCheck":False,"autoInstall":False}},open(prof+"/config/config.json","w"))
p=subprocess.Popen([sys.argv[1],url],env={**os.environ,"MB_PROFILE_DIR":prof,"RUST_LOG":"info"})
k=ctypes.WinDLL("kernel32"); k.OpenProcess.restype=w.HANDLE
def ours(pid):  # the program starts itself again without administrator rights
    h=k.OpenProcess(0x1000,False,pid)
    if not h: return False
    b=ctypes.create_unicode_buffer(500); n=w.DWORD(500); k.QueryFullProcessImageNameW(w.HANDLE(h),0,b,ctypes.byref(n)); k.CloseHandle(w.HANDLE(h))
    return b.value.lower().endswith("gunu.exe")
def shot(name):
    subprocess.run(["powershell","-NoProfile","-Command","Add-Type -AssemblyName System.Windows.Forms,System.Drawing;$b=[System.Windows.Forms.SystemInformation]::VirtualScreen;$i=New-Object System.Drawing.Bitmap $b.Width,$b.Height;[System.Drawing.Graphics]::FromImage($i).CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size);$i.Save('shots/"+name+".png')"])
os.makedirs("shots",exist_ok=True)
CB=ctypes.WINFUNCTYPE(w.BOOL,w.HWND,w.LPARAM)
def rect(h):
    r=w.RECT(); u.GetWindowRect(h,ctypes.byref(r)); return r.left,r.top,r.right-r.left,r.bottom-r.top
def top():
    out=[]
    def f(h,_):
        pid=w.DWORD(); u.GetWindowThreadProcessId(h,ctypes.byref(pid))
        if u.IsWindowVisible(h) and rect(h)[2]>500 and ours(pid.value): out.append(h)
        return True
    u.EnumWindows(CB(f),0); return out[0] if out else None
def menu():
    out=[]
    def f(h,_):
        if u.IsWindowVisible(h) and rect(h)[2]==280 and rect(h)[3]>30: out.append(rect(h))
        return True
    u.EnumChildWindows(win,CB(f),0); return out[0] if out else None
def at(x,y): u.SetCursorPos(int(x),int(y)); time.sleep(.15)
def left():
    print("  left",round(time.time()*1000),flush=True); u.mouse_event(2,0,0,0,0); time.sleep(.05); u.mouse_event(4,0,0,0,0)
def right(): u.mouse_event(8,0,0,0,0); time.sleep(.05); u.mouse_event(16,0,0,0,0)
def key(k): u.keybd_event(k,0,0,0); u.keybd_event(k,0,2,0)
def until(want,limit=3):
    t=time.time()
    while time.time()-t<limit:
        if bool(menu())==want: return round((time.time()-t)*1000)
        time.sleep(.01)
    return None
for _ in range(200):
    win=top()
    if win and hits: break
    time.sleep(.1)
time.sleep(8); win=top(); u.SetForegroundWindow(win)
print("window",rect(win),"hits",hits,flush=True)
X,Y,W_,H_=rect(win); bad=0
shot("start")
def children():
    def f(h,_):
        c=ctypes.create_unicode_buffer(99); u.GetClassNameW(h,c,99); print("  child",c.value,rect(h),bool(u.IsWindowVisible(h)))
        return True
    u.EnumChildWindows(win,CB(f),0)
at(X+500,Y+400); right(); time.sleep(2); children(); key(0x1B); time.sleep(1)
def say(name,ok,more=""):
    global bad; bad+=not ok; print("OK  " if ok else "FAIL",name,more,flush=True)
def open_at(x,y):
    at(X+x,Y+y); right(); return until(True)
def reset():
    if menu(): key(0x1B); until(False,1)
    time.sleep(.4)
for name,wait in [("at once",0),("after 100 ms",.1),("after 250 ms",.25),("after 600 ms",.6),("after 2 s",2)]:
    for n in range(2):
        o=open_at(500,400); time.sleep(wait)
        at(X+200,Y+600); left(); c=until(False)
        say(f"left click {name} #{n}",o is not None and c is not None,f"opened {o} ms, closed {c} ms"); reset()
o=open_at(350,300); time.sleep(.6); at(X+900,Y+600); left(); say("menu of a text field",bool(o) and until(False) is not None); reset()
open_at(500,400); time.sleep(.6); at(X+W_/2+150,Y+15); left(); say("click in the top bar",until(False) is not None); reset()
open_at(300,400); time.sleep(.6); m1=menu(); at(X+800,Y+500); right(); time.sleep(1); m2=menu(); say("right click elsewhere moves the menu",bool(m2) and m1!=m2,f"{m1} {m2}"); reset()
open_at(500,400); time.sleep(.6); m=menu()
if m:
    at(m[0]+m[2]/2,m[1]+3); left(); time.sleep(.5); say("a click on the menu's edge keeps it",bool(menu())); reset()
n=len(hits); ran=False
for dy in range(20,300,32):
    if ran: break
    o=open_at(500,400); m=menu()
    if not m or dy>m[3]: break
    time.sleep(.5); at(m[0]+100,m[1]+dy); left(); time.sleep(1); ran=len(hits)>n; reset()
say("an item of the menu still works (reload)",ran,str(hits[n:]))
say("still running",top() is not None)
subprocess.run(["taskkill","/F","/T","/IM","gunu.exe"],capture_output=True)
t=os.path.join(tempfile.gettempdir(),"gunu-trace.txt")
if os.path.exists(t):
    last=None
    for l in open(t).read().splitlines()[:400]: print("T",l)
sys.exit(1 if bad else 0)
