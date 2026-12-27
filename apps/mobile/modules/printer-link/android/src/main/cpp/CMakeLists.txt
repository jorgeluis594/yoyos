cmake_minimum_required(VERSION 3.22.1)
project(yoyos_printer_link CXX)

add_library(yoyos_printer_link SHARED send_queue.cpp)
# Android 15 devices with 16 KB pages refuse libraries aligned to 4 KB.
target_link_options(yoyos_printer_link PRIVATE "-Wl,-z,max-page-size=16384")
