# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.

# Puts the new Spark Edge UI into SparkMoE, which serves it under /next/.
# scripts/build-windows.ps1 and scripts/build-linux.sh run "npm run build" here first.
# Without a build, the library is empty and /next/ says that the UI is not part of the build.

set(SPARK_UI_DIST_DIR "${CMAKE_CURRENT_SOURCE_DIR}/dist" CACHE PATH "Built files of the new Spark Edge UI (npm run build in tools/spark-ui)")

add_executable(spark-ui-embed embed.cpp)
target_compile_features(spark-ui-embed PRIVATE cxx_std_17)
set_target_properties(spark-ui-embed PROPERTIES RUNTIME_OUTPUT_DIRECTORY "${CMAKE_CURRENT_BINARY_DIR}")

set(SPARK_UI_CPP "${CMAKE_CURRENT_BINARY_DIR}/spark-ui.cpp")
set(SPARK_UI_H   "${CMAKE_CURRENT_BINARY_DIR}/spark-ui.h")

# Runs on every build, so a new npm build is always picked up.
# The tool writes its output only when it changed, so nothing is compiled again without a reason.
add_custom_target(spark-ui-assets ALL
    BYPRODUCTS ${SPARK_UI_CPP} ${SPARK_UI_H}
    COMMAND spark-ui-embed ${SPARK_UI_CPP} ${SPARK_UI_H} ${SPARK_UI_DIST_DIR}
    COMMENT "Embedding the new Spark Edge UI"
    VERBATIM
)
add_dependencies(spark-ui-assets spark-ui-embed)

set_source_files_properties(${SPARK_UI_CPP} ${SPARK_UI_H} PROPERTIES GENERATED TRUE)
add_library(spark-ui STATIC ${SPARK_UI_CPP} ${SPARK_UI_H})
target_compile_features(spark-ui PRIVATE cxx_std_17)
add_dependencies(spark-ui spark-ui-assets)
target_include_directories(spark-ui PUBLIC ${CMAKE_CURRENT_BINARY_DIR})
