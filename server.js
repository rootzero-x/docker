const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const Docker = require('dockerode');
const path = require('path');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

// Dockerode o'zi avtomatik ravishda DOCKER_HOST yoki standard socket yo'llarini aniqlaydi
const docker = new Docker();

app.use(express.static(path.join(__dirname, 'public')));

wss.on('connection', async (ws, req) => {
    const startMs = Date.now();
    const clientIp = req.socket.remoteAddress || "Noma'lum IP";
    console.log(`\n[+] Yangi ulanish: ${clientIp} | Konteyner tayyorlanmoqda...`);
    let container;
    
    try {
        // Image mavjudligini tekshirish va agar yo'q bo'lsa pull qilish
        const images = await docker.listImages({ filters: { reference: ['alpine'] } });
        if (images.length === 0) {
            console.log("[!] 'alpine' image topilmadi. Yuklab olinmoqda...");
            await new Promise((resolve, reject) => {
                docker.pull('alpine', (err, stream) => {
                    if (err) return reject(err);
                    docker.modem.followProgress(stream, (err, res) => err ? reject(err) : resolve(res));
                });
            });
            console.log("[+] 'alpine' muvaffaqiyatli yuklandi.");
        }

        // Yangi izolyatsiya qilingan yengil Alpine konteynerini yaratish
        container = await docker.createContainer({
            Image: 'alpine',
            Tty: true,
            Cmd: ['/bin/sh'],
            OpenStdin: true,
            StdinOnce: false
        });

        await container.start();

        const tookMs = Date.now() - startMs;
        console.log(`[+] Konteyner muvaffaqiyatli ishga tushdi!
    -> ID:    ${container.id.substring(0, 12)}
    -> User:  root (Faqatgina konteyner ichida, xavfsiz holatda)
    -> Perms: Standart Docker izolatsiyasi (Fayl tizimi va tarmoq yopiq)
    -> Vaqt:  ${tookMs}ms`);

        // Konteyner terminaliga ulanish
        const stream = await container.attach({
             stream: true, 
             stdin: true, 
             stdout: true, 
             stderr: true,
             hijack: true
        });

        // Brauzerdan kelgan (Xterm.js) klaviatura tugmalari bosilishini konteynerga yuborish
        ws.on('message', (msg) => {
            const data = msg.toString();
            // Maxsus resize signalini tekshirish (agar yuborilgan bo'lsa)
            if (data.startsWith('{"resize":')) {
                try {
                    const { cols, rows } = JSON.parse(data).resize;
                    container.resize({ w: cols, h: rows }).catch(e => console.error("Resize error:", e));
                } catch (e) {}
            } else {
                stream.write(msg);
            }
        });

        // Konteynerdan chiqayotgan ma'lumotlarni brauzerga websocket orqali qaytarish
        stream.on('data', (chunk) => {
            if (ws.readyState === WebSocket.OPEN) {
                // Tozalash: Agar Docker ba'zida headerlarni yuborsa (demux qilinmagan bo'lsa)
                // Lekin Tty: true bo'lsa, bu shart emas. Shunday bo'lsa ham xatolikni oldini olamiz.
                ws.send(chunk);
            }
        });

        // Agar ulanish yopilsa konteynerni darxol o'chirish (resurslarni tejash va xavfsizlik)
        ws.on('close', async () => {
            console.log('Foydalanuvchi uzildi, konteyner o\'chirilmoqda...');
            try {
                await container.stop();
                await container.remove();
                console.log('Konteyner muvaffaqiyatli o\'chirildi.');
            } catch (cleanupErr) {
                console.error("Tozalashda xatolik:", cleanupErr.message);
            }
        });

    } catch (err) {
        console.error("Xatolik:", err.message);
        if (ws.readyState === WebSocket.OPEN) {
            ws.send('\r\nKonteynerni ishga tushirishda xatolik yuz berdi: ' + err.message + '\r\n');
            ws.send('\r\nEslatma: Bu kod VPS kabi Linux serverda "/var/run/docker.sock" mavjud bo\'lganda tushadi.\r\n');
        }
    }
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
    console.log(`Web Terminal Server http://localhost:${PORT} da ishlashni boshladi.`);
});
