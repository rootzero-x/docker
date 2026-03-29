const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const Docker = require('dockerode');
const path = require('path');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

// dockerode ulanish sozlamalari (VPS da qanaqa bo'lsa shunday qoladi, linux uchun odatda shunday)
const socketPath = process.env.DOCKER_SOCKET || '/var/run/docker.sock';
const docker = new Docker({ socketPath: socketPath });

app.use(express.static(path.join(__dirname, 'public')));

wss.on('connection', async (ws) => {
    console.log('Yangi foydalanuvchi ulandi');
    let container;
    
    try {
        // Yangi izolyatsiya qilingan yengil Alpine konteynerini yaratish
        // (Xavfsizlik va o'quv muhiti uchun)
        container = await docker.createContainer({
            Image: 'alpine', // Eng yengil va tezkor linux distributivi
            Tty: true,
            Cmd: ['/bin/sh'],
            OpenStdin: true,
            StdinOnce: false
        });

        await container.start();

        // Konteyner terminaliga ulanish
        const stream = await container.attach({
             stream: true, 
             stdin: true, 
             stdout: true, 
             stderr: true 
        });

        // Brauzerdan kelgan (Xterm.js) klaviatura tugmalari bosilishini konteynerga yuborish
        ws.on('message', (msg) => {
            stream.write(msg);
        });

        // Konteynerdan chiqayotgan ma'lumotlarni brauzerga websocket orqali qaytarish
        stream.on('data', (chunk) => {
            if (ws.readyState === WebSocket.OPEN) {
                ws.send(chunk.toString('utf8'));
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
