#!/bin/sh
# Renders every view at the phone's real size (360x780 dp, 3x).
cd "$(dirname "$0")" || exit 1
shot() { p=$(mktemp -d); timeout 45 chromium --headless=new --user-data-dir="$p" --allow-file-access-from-files --hide-scrollbars --force-device-scale-factor=3 --window-size=360,780 --virtual-time-budget=3000 --screenshot="$PWD/$1.png" "file://$PWD/mock.html?$2" >/dev/null 2>&1; rm -rf "$p"; }
shot 1-lista "v=list" & shot 2-chat "v=chat" & shot 3-chat-aviso "v=aviso" &
wait
shot 1-lista-oscuro "v=list&dark" & shot 2-chat-oscuro "v=chat&dark" & shot 3-chat-aviso-oscuro "v=aviso&dark" &
wait
shot 4-lista-cliente "v=listc" & shot 5-chat-cliente "v=cliente" & shot 6-chat-cliente-pedido "v=pedido" &
wait
shot 7-lista-nombre-numero "v=listn" & shot 8-chat-pedido-abierto "v=cruce" & shot 9-chat-dos-pedidos "v=cruce2" &
wait
magick montage 7-lista-nombre-numero.png 8-chat-pedido-abierto.png 9-chat-dos-pedidos.png -resize 620x -tile 3x -geometry +20+20 -background "#8a8580" resumen-pedidos.png
magick montage 4-lista-cliente.png 5-chat-cliente.png 6-chat-cliente-pedido.png -resize 620x -tile 3x -geometry +20+20 -background "#8a8580" resumen-cliente.png
magick montage 1-lista.png 2-chat.png 3-chat-aviso.png 1-lista-oscuro.png 2-chat-oscuro.png 3-chat-aviso-oscuro.png -resize 620x -tile 3x -geometry +20+20 -background '#8a8580' resumen.png
