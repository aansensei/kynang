import re
import os

html_path = r"C:\Users\Thien An Nguyen\kynang\tienlen-online\index.html"
with open(html_path, 'r', encoding='utf-8') as f:
    content = f.read()

# CSS
style1 = re.search(r'<style>(.*?)</style>', content, re.DOTALL)
style2 = re.search(r'<style>\s*/\* LOBBY UI(.*?)</style>', content, re.DOTALL)

if style1:
    with open(r"C:\Users\Thien An Nguyen\kynang\tienlen-online\css\style.css", 'w', encoding='utf-8') as f:
        f.write(style1.group(1).strip())
if style2:
    with open(r"C:\Users\Thien An Nguyen\kynang\tienlen-online\css\lobby.css", 'w', encoding='utf-8') as f:
        f.write("/* LOBBY UI" + style2.group(1).strip())

content = re.sub(r'<style>.*?</style>', '', content, flags=re.DOTALL)
content = content.replace('</head>', '    <link rel="stylesheet" href="css/style.css">\n    <link rel="stylesheet" href="css/lobby.css">\n</head>')


js_match = re.search(r'<script>(.*?)</script>', content, re.DOTALL)
if js_match:
    js_text = js_match.group(1)
    
    sections = {
        'net.js': r'/\* ================= NETWORK MODULE ================= \*/(.*?)/\* ================= CONSTANTS & STATE ================= \*/',
        'ai.js': r'/\* ================= AI MODULE \(PERSONALITY\) ================= \*/(.*?)/\* ================= UI MODULE ================= \*/',
        'ui.js': r'/\* ================= UI MODULE ================= \*/(.*?)/\* ================= GAME CONTROLLER ================= \*/',
        'game.js': r'/\* ================= GAME CONTROLLER ================= \*/(.*)'
    }
    
    for filename, pattern in sections.items():
        match = re.search(pattern, js_text, re.DOTALL)
        if match:
            with open(fr"C:\Users\Thien An Nguyen\kynang\tienlen-online\js\{filename}", 'w', encoding='utf-8') as f:
                f.write(match.group(0).replace(re.search(r'/\* ================= .*? ================= \*/', match.group(0)[1:]).group(0), '') if filename != 'game.js' else match.group(0))

    # Remove all inline script
    content = re.sub(r'<script>.*?</script>', '', content, flags=re.DOTALL)
    
    # Add script tags
    scripts = """
    <script src="js/constants.js"></script>
    <script src="js/logic.js"></script>
    <script src="js/ai.js"></script>
    <script src="js/ui.js"></script>
    <script src="js/net.js"></script>
    <script src="js/game.js"></script>
    """
    content = content.replace('</body>', scripts + '\n</body>')

with open(html_path, 'w', encoding='utf-8') as f:
    f.write(content)

print("Split successful!")
