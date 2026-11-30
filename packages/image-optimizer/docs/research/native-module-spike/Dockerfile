FROM public.ecr.aws/amazonlinux/amazonlinux:2023
RUN dnf install -y gcc gcc-c++ make cmake tar gzip binutils && dnf clean all
RUN curl -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal
ENV PATH=/root/.cargo/bin:$PATH
WORKDIR /work
COPY Cargo.toml build.rs ./
COPY src src
ARG FEATURES=padwebp
ARG OPT=3
RUN CARGO_PROFILE_RELEASE_OPT_LEVEL=$OPT cargo build --release --no-default-features --features "$FEATURES"
RUN cp target/release/libgifmod.so /gifmod.node && strip /gifmod.node
